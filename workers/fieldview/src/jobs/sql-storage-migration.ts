import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { createDiscoveryServiceClient } from "./discovery-client.ts";
import {
  SQL_MIGRATION_TARGETS_PER_MESSAGE,
  type SqlMigrationQueueBinding,
  type SqlMigrationQueueEnvironment,
  type SqlMigrationQueueMessage,
  type SqlMigrationReceipt,
  type SqlMigrationTarget,
} from "./sql-storage-migration-queue.ts";

type RuntimeKind = "event" | "team";
type RuntimeTarget = SqlMigrationTarget;
type SqlTableCounts = {
  runtime_metadata: number;
  provider_resources: number;
  provider_representations: number;
  analytics_records: number;
};
const EMPTY_TABLE_COUNTS: SqlTableCounts = {
  runtime_metadata: 0, provider_resources: 0, provider_representations: 0, analytics_records: 0,
};
type MigrationRecord = {
  workflow_id: string;
  status: "running" | "completed" | "failed";
  stage: "enumerating" | "migrating" | "verifying" | "complete" | "failed";
  total: number;
  completed: number;
  imported_records: number;
  table_counts: SqlTableCounts;
  started_at: number;
  updated_at: number;
  completed_at: number | null;
  error: string | null;
};
interface StorageMigrationEnvironment extends RuntimeEnvironment, SqlMigrationQueueEnvironment {
  SQL_STORAGE_MIGRATION_QUEUE: SqlMigrationQueueBinding;
}
interface StorageMigrationParameters {
  requestedAt?: number;
  resumeFromWorkflowId?: string;
}
interface MigrationBatchCompletion {
  workflow_id: string;
  batch_id: string;
  success: boolean;
  completed_targets: RuntimeTarget[];
  failed_targets: Array<{ target: RuntimeTarget; error: string }>;
  imported_records: number;
}
const RUN_PREFIX = "admin/storage-migration/runs/";

async function enumerateRegistry(
  store: ReturnType<typeof createDiscoveryServiceClient>,
  kind: RuntimeKind,
): Promise<RuntimeTarget[]> {
  const prefix = kind === "event" ? "registry/runtime-events/" : "registry/runtime-teams/";
  const targets: RuntimeTarget[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const registryKey of page.keys) {
      const key = registryKey.slice(prefix.length).replace(/\\.json$/, "");
      const valid = kind === "team" ? /^frc\\d+$/.test(key) : /^[a-zA-Z0-9_-]+$/.test(key);
      if (!valid) throw new Error("Invalid " + kind + " runtime registry key: " + registryKey);
      targets.push({ kind, key });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return targets.sort((a, b) => a.key.localeCompare(b.key));
}
function isSqlTableCounts(value: unknown): value is SqlTableCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const counts = value as Record<string, unknown>;
  return ["runtime_metadata", "provider_resources", "provider_representations", "analytics_records"]
    .every((key) => Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0);
}

/**
 * The Workflow only enumerates identities, enqueues bounded work, and verifies
 * receipts. Queue consumers invoke the existing authenticated migration route,
 * keeping Durable Object calls out of the Workflow invocation.
 */
export class SqlStorageMigrationWorkflow extends WorkflowEntrypoint<
  StorageMigrationEnvironment,
  StorageMigrationParameters
> {
  async run(
    event: WorkflowEvent<StorageMigrationParameters>,
    step: WorkflowStep,
  ): Promise<Record<string, unknown>> {
    const workflowId = event.instanceId;
    const requestedAt = event.payload?.requestedAt ?? Date.now();
    const resumeFromWorkflowId = event.payload?.resumeFromWorkflowId;
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(workflowId)) {
      throw new Error("SQL storage migration requires a valid Workflow instance ID");
    }
    if (resumeFromWorkflowId !== undefined &&
        (!/^[a-zA-Z0-9_-]{1,160}$/.test(resumeFromWorkflowId) || resumeFromWorkflowId === workflowId)) {
      throw new Error("SQL storage migration resume source must be a different valid Workflow instance ID");
    }
    if (!this.env.RUNTIME_ADMIN_TOKEN) throw new Error("Runtime admin authorization is not configured");
    if (!this.env.SQL_STORAGE_MIGRATION_QUEUE) throw new Error("SQL storage migration Queue is unavailable");

    const store = createDiscoveryServiceClient(this.env);
    const runKey = RUN_PREFIX + workflowId + "/record.json";
    const initial: MigrationRecord = {
      workflow_id: workflowId, status: "running", stage: "enumerating",
      total: 0, completed: 0, imported_records: 0, table_counts: { ...EMPTY_TABLE_COUNTS },
      started_at: requestedAt, updated_at: Date.now(), completed_at: null, error: null,
    };
    await step.do("initialize-sql-storage-migration", async () => {
      const existing = await store.get<MigrationRecord>(runKey);
      if (!existing) await store.put(runKey, JSON.stringify(initial));
      return { workflow_id: workflowId };
    });

    try {
      const targets = await step.do("enumerate-registered-runtimes", async () => {
        const [events, teams] = await Promise.all([
          enumerateRegistry(store, "event"),
          enumerateRegistry(store, "team"),
        ]);
        if (events.length === 0 || teams.length === 0) {
          throw new Error("Both runtime registries must be populated before SQL migration can begin");
        }
        const combined = [...events, ...teams];
        const identities = new Set(combined.map(({ kind, key }) => kind + ":" + key));
        if (identities.size !== combined.length) throw new Error("Runtime registry contains duplicate identities");
        await store.put(runKey, JSON.stringify({
          ...initial, stage: "migrating", total: combined.length, updated_at: Date.now(),
        }));
        return combined;
      });

      const messages: SqlMigrationQueueMessage[] = [];
      for (let offset = 0; offset < targets.length; offset += SQL_MIGRATION_TARGETS_PER_MESSAGE) {
        const batchIndex = messages.length;
        messages.push({
          version: 1,
          workflow_id: workflowId,
          batch_id: "sql-migration-" + String(batchIndex).padStart(4, "0"),
          event_type: "sql-migration-" + String(batchIndex).padStart(4, "0"),
          ...(resumeFromWorkflowId ? { resume_from_workflow_id: resumeFromWorkflowId } : {}),
          targets: targets.slice(offset, offset + SQL_MIGRATION_TARGETS_PER_MESSAGE),
        });
      }

      await step.do("enqueue-sql-storage-migration-batches", async () => {
        for (let offset = 0; offset < messages.length; offset += 100) {
          await this.env.SQL_STORAGE_MIGRATION_QUEUE.sendBatch(
            messages.slice(offset, offset + 100).map((body) => ({ body })),
          );
        }
        return { batches: messages.length, runtimes: targets.length };
      });

      const workflowStep = step as WorkflowStep & {
        waitForEvent<T>(name: string, options: { type: string; timeout?: string }): Promise<{ payload: T }>;
      };
      let completed = 0;
      for (const message of messages) {
        const result = await workflowStep.waitForEvent<MigrationBatchCompletion>(
          "wait-for-" + message.batch_id,
          { type: message.event_type, timeout: "24 hours" },
        );
        const completion = result.payload;
        if (completion.workflow_id !== workflowId || completion.batch_id !== message.batch_id ||
            !Array.isArray(completion.completed_targets) || !Array.isArray(completion.failed_targets) ||
            !Number.isSafeInteger(completion.imported_records) || completion.imported_records < 0) {
          throw new Error("Received an invalid SQL migration Queue completion for " + message.batch_id);
        }
        completed += completion.completed_targets.length;
        if (!completion.success || completion.failed_targets.length > 0 ||
            completion.completed_targets.length !== message.targets.length) {
          throw new Error(
            "SQL migration Queue batch " + message.batch_id + " failed: " +
            completion.failed_targets.map((item) => item.target.kind + ":" + item.target.key + " " + item.error).join("; ").slice(0, 700),
          );
        }
      }

      const finalRecord = await step.do("verify-sql-storage-migration-complete", async () => {
        const [latestEvents, latestTeams] = await Promise.all([
          enumerateRegistry(store, "event"),
          enumerateRegistry(store, "team"),
        ]);
        const latest = [...latestEvents, ...latestTeams];
        const expected = new Set(targets.map(({ kind, key }) => kind + ":" + key));
        const current = new Set(latest.map(({ kind, key }) => kind + ":" + key));
        if (expected.size !== current.size || [...expected].some((identity) => !current.has(identity))) {
          throw new Error("Runtime registry changed during migration; rerun after registration activity settles");
        }
        const receiptPrefix = RUN_PREFIX + workflowId + "/receipts/";
        const receipts: SqlMigrationReceipt[] = [];
        let receiptCursor: string | undefined;
        do {
          const page = await store.list({
            prefix: receiptPrefix, limit: 1000, includeValues: true,
            ...(receiptCursor ? { cursor: receiptCursor } : {}),
          });
          for (const item of page.records ?? []) {
            if (!item.value || typeof item.value !== "object") {
              throw new Error("SQL storage migration contains an invalid per-runtime receipt");
            }
            receipts.push(item.value as SqlMigrationReceipt);
          }
          receiptCursor = page.truncated ? page.cursor : undefined;
        } while (receiptCursor);
        if (receipts.length !== targets.length) {
          throw new Error("SQL storage migration is missing one or more per-runtime receipts");
        }
        const receiptIdentities = new Set(receipts.map((receipt) => receipt.kind + ":" + receipt.key));
        if (receiptIdentities.size !== targets.length ||
            targets.some(({ kind, key }) => !receiptIdentities.has(kind + ":" + key))) {
          throw new Error("SQL storage migration receipts do not match the registered runtime inventory");
        }
        const verifiedImported = receipts.reduce((sum, receipt) => sum + receipt.imported, 0);
        const verifiedTableCounts = receipts.reduce((counts, receipt) => ({
          runtime_metadata: counts.runtime_metadata + receipt.table_counts.runtime_metadata,
          provider_resources: counts.provider_resources + receipt.table_counts.provider_resources,
          provider_representations: counts.provider_representations + receipt.table_counts.provider_representations,
          analytics_records: counts.analytics_records + receipt.table_counts.analytics_records,
        }), { ...EMPTY_TABLE_COUNTS });
        const completedAt = Date.now();
        const record: MigrationRecord = {
          workflow_id: workflowId, status: "completed", stage: "complete",
          total: targets.length, completed: receipts.length,
          imported_records: verifiedImported, table_counts: verifiedTableCounts,
          started_at: requestedAt, updated_at: completedAt, completed_at: completedAt, error: null,
        };
        await store.put(runKey, JSON.stringify(record));
        return record;
      });
      return finalRecord;
    } catch (error) {
      const detail = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await step.do("record-sql-storage-migration-failure", async () => {
        const current = await store.get<MigrationRecord>(runKey) ?? initial;
        await store.put(runKey, JSON.stringify({
          ...current, status: "failed", stage: "failed",
          updated_at: Date.now(), completed_at: Date.now(), error: detail,
        }));
        return { error: detail };
      });
      throw error;
    }
  }
}
