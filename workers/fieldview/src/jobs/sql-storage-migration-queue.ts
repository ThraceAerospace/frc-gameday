import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { createDiscoveryServiceClient } from "./discovery-client.ts";

export type SqlMigrationRuntimeKind = "event" | "team";
export interface SqlMigrationTarget { kind: SqlMigrationRuntimeKind; key: string }
export interface SqlMigrationQueueMessage {
  version: 1;
  workflow_id: string;
  batch_id: string;
  event_type: string;
  resume_from_workflow_id?: string;
  targets: SqlMigrationTarget[];
}
export interface SqlMigrationQueueBinding {
  sendBatch(messages: Array<{ body: SqlMigrationQueueMessage }>): Promise<unknown>;
}
export interface SqlMigrationQueueConsumerMessage {
  body: unknown;
  attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}
export interface SqlMigrationQueueBatch {
  queue: string;
  messages: readonly SqlMigrationQueueConsumerMessage[];
}
export interface SqlMigrationQueueEnvironment extends RuntimeEnvironment {
  SQL_STORAGE_MIGRATION_QUEUE: SqlMigrationQueueBinding;
  STORAGE_MIGRATION_WORKFLOW: Workflow;
}
type SqlTableCounts = {
  runtime_metadata: number;
  provider_resources: number;
  provider_representations: number;
  analytics_records: number;
};
export type SqlMigrationReceipt = {
  kind: SqlMigrationRuntimeKind;
  key: string;
  imported: number;
  already_migrated: boolean;
  table_counts: SqlTableCounts;
  completed_at: number;
};
type BatchCompletion = {
  workflow_id: string;
  batch_id: string;
  success: boolean;
  completed_targets: SqlMigrationTarget[];
  failed_targets: Array<{ target: SqlMigrationTarget; error: string }>;
  imported_records: number;
};
const RUN_PREFIX = "admin/storage-migration/runs/";
const MAX_TRANSIENT_DELIVERIES = 6;
const DEAD_LETTER_QUEUE = "fieldview-sql-storage-migration-dlq";
const QUOTA_PAUSE_KEY = "admin/storage-migration/quota-pause.json";
type QuotaPause = { pause_until: number; detected_at: number; reason: string };
export const SQL_MIGRATION_TARGETS_PER_MESSAGE = 25;

function validTarget(value: unknown): value is SqlMigrationTarget {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (item.kind === "event" && typeof item.key === "string" && /^[a-zA-Z0-9_-]+$/.test(item.key)) ||
    (item.kind === "team" && typeof item.key === "string" && /^frc\d+$/.test(item.key));
}
function validMessage(value: unknown): value is SqlMigrationQueueMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return item.version === 1 &&
    typeof item.workflow_id === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(item.workflow_id) &&
    typeof item.batch_id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(item.batch_id) &&
    typeof item.event_type === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(item.event_type) &&
    (item.resume_from_workflow_id === undefined ||
      (typeof item.resume_from_workflow_id === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(item.resume_from_workflow_id))) &&
    Array.isArray(item.targets) && item.targets.length > 0 &&
    item.targets.length <= SQL_MIGRATION_TARGETS_PER_MESSAGE && item.targets.every(validTarget);
}
function receiptKey(workflowId: string, target: SqlMigrationTarget): string {
  return RUN_PREFIX + workflowId + "/receipts/" + target.kind + "/" + target.key + ".json";
}
function isCounts(value: unknown): value is SqlTableCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const counts = value as Record<string, unknown>;
  return ["runtime_metadata", "provider_resources", "provider_representations", "analytics_records"]
    .every((key) => Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0);
}
function validReceipt(value: unknown, target: SqlMigrationTarget): value is SqlMigrationReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  return receipt.kind === target.kind && receipt.key === target.key &&
    Number.isSafeInteger(receipt.imported) && Number(receipt.imported) >= 0 &&
    typeof receipt.already_migrated === "boolean" && isCounts(receipt.table_counts);
}
async function loadReceipt(
  env: SqlMigrationQueueEnvironment,
  workflowId: string,
  target: SqlMigrationTarget,
): Promise<SqlMigrationReceipt | null> {
  const store = createDiscoveryServiceClient(env);
  const value = await store.get<SqlMigrationReceipt>(receiptKey(workflowId, target));
  if (value === null) return null;
  if (!validReceipt(value, target)) throw new Error("Invalid existing SQL migration receipt for " + target.kind + ":" + target.key);
  return value;
}
function errorDetail(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
}
function isDoRowsQuotaError(error: unknown): boolean {
  const detail = errorDetail(error).toLowerCase();
  return (detail.includes("durable object") || detail.includes("durable objects") || detail.includes("sqlite")) &&
    (detail.includes("rows written") || detail.includes("write quota") || detail.includes("quota exceeded"));
}
function secondsUntilUtcQuotaReset(now = Date.now()): number {
  const nextUtcMidnight = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
  return Math.min(86_400, Math.max(60, Math.ceil((nextUtcMidnight - now) / 1_000) + 60));
}
async function activeQuotaPause(env: SqlMigrationQueueEnvironment): Promise<QuotaPause | null> {
  const pause = await createDiscoveryServiceClient(env).get<QuotaPause>(QUOTA_PAUSE_KEY);
  return pause && Number.isSafeInteger(pause.pause_until) && pause.pause_until > Date.now() ? pause : null;
}
async function recordQuotaPause(env: SqlMigrationQueueEnvironment, error: unknown): Promise<QuotaPause> {
  const store = createDiscoveryServiceClient(env);
  const existing = await store.get<QuotaPause>(QUOTA_PAUSE_KEY);
  if (existing && existing.pause_until > Date.now()) return existing;
  const detectedAt = Date.now();
  const pause: QuotaPause = {
    pause_until: detectedAt + secondsUntilUtcQuotaReset(detectedAt) * 1_000,
    detected_at: detectedAt, reason: errorDetail(error),
  };
  await store.put(QUOTA_PAUSE_KEY, JSON.stringify(pause));
  return pause;
}
async function sendCompletionEvent(
  env: SqlMigrationQueueEnvironment,
  message: SqlMigrationQueueMessage,
  completion: BatchCompletion,
): Promise<boolean> {
  const workflow = await env.STORAGE_MIGRATION_WORKFLOW.get(message.workflow_id);
  const status = await workflow.status();
  if (["complete", "completed", "errored", "failed", "terminated", "cancelled"].includes(status.status)) {
    console.warn("[SQL_STORAGE_MIGRATION_QUEUE] Skipping completion event for terminal Workflow", {
      workflow_id: message.workflow_id, status: status.status, batch_id: message.batch_id,
    });
    return false;
  }
  await workflow.sendEvent({ type: message.event_type, payload: completion });
  return true;
}

async function migrateTarget(
  env: SqlMigrationQueueEnvironment,
  message: SqlMigrationQueueMessage,
  target: SqlMigrationTarget,
): Promise<SqlMigrationReceipt> {
  const store = createDiscoveryServiceClient(env);
  const current = await loadReceipt(env, message.workflow_id, target);
  if (current) return current;
  if (message.resume_from_workflow_id) {
    const previous = await loadReceipt(env, message.resume_from_workflow_id, target);
    if (previous) {
      await store.put(receiptKey(message.workflow_id, target), JSON.stringify(previous));
      return previous;
    }
  }
  if (!env.RUNTIME_ADMIN_TOKEN) throw new Error("Runtime admin authorization is not configured");
  const namespace = target.kind === "event" ? env.EVENT_RUNTIME : env.TEAM_RUNTIME;
  if (!namespace) throw new Error("Missing " + target.kind + " runtime namespace");
  const stub = namespace.get(namespace.idFromName(target.key));
  const headers = new Headers({
    Authorization: "Bearer " + env.RUNTIME_ADMIN_TOKEN,
    ...(target.kind === "event"
      ? { "X-FieldView-Event-Key": target.key }
      : { "X-FieldView-Team-Key": target.key }),
  });
  let response: Response;
  try {
    response = await stub.fetch(new Request("https://fieldview-runtime/internal/admin/storage/migrate", {
      method: "POST", headers,
    }));
  } catch (error) {
    if (isDoRowsQuotaError(error)) throw new Error("DO_ROWS_WRITTEN_QUOTA: " + errorDetail(error));
    throw error;
  }
  const responseText = await response.text();
  type MigrationResponse = { imported?: unknown; alreadyMigrated?: unknown; migrationMarker?: unknown; tableCounts?: unknown };
  let payload: MigrationResponse | null = null;
  try { payload = JSON.parse(responseText) as MigrationResponse; } catch { /* retain error text */ }
  if (!response.ok) {
    if (isDoRowsQuotaError(new Error(responseText))) throw new Error("DO_ROWS_WRITTEN_QUOTA: " + responseText.slice(0, 500));
    throw new Error(target.kind + " runtime " + target.key + " migration returned HTTP " + response.status + ": " + responseText.slice(0, 300));
  }
  if (!payload || !Number.isSafeInteger(payload.imported) || Number(payload.imported) < 0 ||
      typeof payload.alreadyMigrated !== "boolean" || payload.migrationMarker !== true ||
      !isCounts(payload.tableCounts)) {
    throw new Error(target.kind + " runtime " + target.key + " returned an invalid migration receipt");
  }
  const receipt: SqlMigrationReceipt = {
    kind: target.kind, key: target.key, imported: Number(payload.imported),
    already_migrated: payload.alreadyMigrated, table_counts: payload.tableCounts,
    completed_at: Date.now(),
  };
  await store.put(receiptKey(message.workflow_id, target), JSON.stringify(receipt));
  return receipt;
}
async function publishCompletion(
  env: SqlMigrationQueueEnvironment,
  message: SqlMigrationQueueMessage,
  completedTargets: SqlMigrationTarget[],
  failedTargets: Array<{ target: SqlMigrationTarget; error: string }>,
): Promise<void> {
  const store = createDiscoveryServiceClient(env);
  const batchKey = RUN_PREFIX + message.workflow_id + "/batches/" + message.batch_id + ".json";
  let completion = await store.get<BatchCompletion>(batchKey);
  if (!completion) {
    const receipts: SqlMigrationReceipt[] = [];
    for (const target of completedTargets) {
      const receipt = await loadReceipt(env, message.workflow_id, target);
      if (receipt) receipts.push(receipt);
    }
    const imported = receipts.reduce((sum, receipt) => sum + receipt.imported, 0);
    const runKey = RUN_PREFIX + message.workflow_id + "/record.json";
    const run = await store.get<Record<string, unknown>>(runKey);
    if (!run) throw new Error("SQL migration run record is missing");
    const next = {
      ...run,
      completed: Number(run.completed ?? 0) + completedTargets.length,
      imported_records: Number(run.imported_records ?? 0) + imported,
      updated_at: Date.now(),
    };
    completion = {
      workflow_id: message.workflow_id, batch_id: message.batch_id,
      success: failedTargets.length === 0, completed_targets: completedTargets,
      failed_targets: failedTargets, imported_records: imported,
    };
    await store.put(runKey, JSON.stringify(next));
    await store.put(batchKey, JSON.stringify(completion));
  }
  await sendCompletionEvent(env, message, completion);
}
async function consumeDeadLetters(
  batch: SqlMigrationQueueBatch,
  env: SqlMigrationQueueEnvironment,
): Promise<void> {
  for (const message of batch.messages) {
    if (!validMessage(message.body)) { message.ack(); continue; }
    const payload = message.body;
    const completed: SqlMigrationTarget[] = [];
    const failed: Array<{ target: SqlMigrationTarget; error: string }> = [];
    for (const target of payload.targets) {
      const receipt = await loadReceipt(env, payload.workflow_id, target);
      if (receipt) completed.push(target);
      else failed.push({ target, error: "Queue delivery exhausted retries before migration completed" });
    }
    try {
      await publishCompletion(env, payload, completed, failed);
      message.ack();
    } catch (error) {
      console.error("[SQL_STORAGE_MIGRATION_QUEUE] DLQ completion notification failed", {
        workflow_id: payload.workflow_id, batch_id: payload.batch_id,
        error: error instanceof Error ? error.message : String(error),
      });
      message.retry({ delaySeconds: 60 });
    }
  }
}
export async function consumeSqlStorageMigrationQueue(
  batch: SqlMigrationQueueBatch,
  env: SqlMigrationQueueEnvironment,
): Promise<void> {
  if (batch.queue === DEAD_LETTER_QUEUE) {
    await consumeDeadLetters(batch, env);
    return;
  }
  for (const message of batch.messages) {
    if (!validMessage(message.body)) { message.ack(); continue; }
    const payload = message.body;
    let currentTarget: SqlMigrationTarget | null = null;
    try {
      const pause = await activeQuotaPause(env);
      if (pause) {
        const delaySeconds = Math.max(60, Math.ceil((pause.pause_until - Date.now()) / 1_000));
        console.warn("[SQL_STORAGE_MIGRATION_QUEUE] Deferring batch until UTC Durable Object quota reset", {
          workflow_id: payload.workflow_id, batch_id: payload.batch_id,
          pause_until: new Date(pause.pause_until).toISOString(), delay_seconds: delaySeconds,
        });
        message.retry({ delaySeconds });
        continue;
      }
      const completed: SqlMigrationTarget[] = [];
      for (const target of payload.targets) {
        currentTarget = target;
        await migrateTarget(env, payload, target);
        completed.push(target);
      }
      await publishCompletion(env, payload, completed, []);
      message.ack();
    } catch (error) {
      const detail = errorDetail(error);
      if (isDoRowsQuotaError(error)) {
        const pause = await recordQuotaPause(env, error);
        const delaySeconds = Math.max(60, Math.ceil((pause.pause_until - Date.now()) / 1_000));
        console.warn("[SQL_STORAGE_MIGRATION_QUEUE] DO row-write quota exhausted; pausing until UTC reset", JSON.stringify({
          workflow_id: payload.workflow_id, batch_id: payload.batch_id,
          attempts: message.attempts, pause_until: new Date(pause.pause_until).toISOString(),
          delay_seconds: delaySeconds, error: detail,
        }));
        message.retry({ delaySeconds });
        continue;
      }
      if (message.attempts >= MAX_TRANSIENT_DELIVERIES) {
        const completedTargets: SqlMigrationTarget[] = [];
        const failedTargets: Array<{ target: SqlMigrationTarget; error: string }> = [];
        for (const target of payload.targets) {
          const receipt = await loadReceipt(env, payload.workflow_id, target);
          if (receipt) completedTargets.push(target);
          else failedTargets.push({
            target,
            error: currentTarget && currentTarget.kind === target.kind && currentTarget.key === target.key
              ? detail.slice(0, 500)
              : "Batch stopped before this target could be migrated",
          });
        }
        try {
          await publishCompletion(env, payload, completedTargets, failedTargets);
          message.ack();
        } catch (completionError) {
          console.error("[SQL_STORAGE_MIGRATION_QUEUE] Unable to publish terminal batch failure", {
            workflow_id: payload.workflow_id, batch_id: payload.batch_id,
            error: errorDetail(completionError),
          });
          message.retry({ delaySeconds: 300 });
        }
        continue;
      }
      console.warn("[SQL_STORAGE_MIGRATION_QUEUE] Retrying migration batch", JSON.stringify({
        workflow_id: payload.workflow_id, batch_id: payload.batch_id,
        attempts: message.attempts, error: detail.slice(0, 500),
      }));
      message.retry({ delaySeconds: 60 });
    }
  }
}
