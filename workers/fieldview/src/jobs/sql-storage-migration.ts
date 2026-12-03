import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { createDiscoveryServiceClient } from "./discovery-client.ts";

type RuntimeKind = "event" | "team";
type RuntimeTarget = { kind: RuntimeKind; key: string };
type SqlTableCounts = { runtime_metadata: number; provider_resources: number; provider_representations: number; analytics_records: number };
const EMPTY_TABLE_COUNTS: SqlTableCounts = { runtime_metadata: 0, provider_resources: 0, provider_representations: 0, analytics_records: 0 };
type MigrationReceipt = {
  kind: RuntimeKind;
  key: string;
  imported: number;
  already_migrated: boolean;
  table_counts: SqlTableCounts;
  completed_at: number;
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

interface StorageMigrationEnvironment extends RuntimeEnvironment {
  STORAGE_MIGRATION_WORKFLOW: Workflow;
}

interface StorageMigrationParameters {
  requestedAt?: number;
  resumeFromWorkflowId?: string;
}

const RUN_PREFIX = "admin/storage-migration/runs/";
const BATCH_SIZE = 1;
const CONCURRENCY = 1;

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
      const key = registryKey.slice(prefix.length).replace(/\.json$/, "");
      const valid = kind === "team" ? /^frc\d+$/.test(key) : /^[a-zA-Z0-9_-]+$/.test(key);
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

async function mapBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, concurrency) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!);
    }
  }));
  return results;
}

/**
 * Temporary one-time cutover workflow. It only visits registered runtime
 * identities and calls each object's explicit, authenticated migration route.
 * Per-object receipts make retries safe even when a batch partially succeeds.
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
    if (!this.env.EVENT_RUNTIME || !this.env.TEAM_RUNTIME) {
      throw new Error("Both EventRuntime and TeamRuntime namespaces are required");
    }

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

      let completed = 0;
      let importedRecords = 0;
      for (let offset = 0; offset < targets.length; offset += BATCH_SIZE) {
        const batch = targets.slice(offset, offset + BATCH_SIZE);
        const result = await step.do(
          "migrate-runtime-batch-" + String(offset / BATCH_SIZE).padStart(4, "0"),
          { retries: { limit: 5, delay: "15 seconds", backoff: "exponential" } },
          async () => {
            const receipts = await mapBounded(batch, CONCURRENCY, async (target) => {
              const receiptKey = RUN_PREFIX + workflowId + "/receipts/" + target.kind + "/" + target.key + ".json";
              const prior = await store.get<MigrationReceipt>(receiptKey);
              if (prior) return prior;
              if (resumeFromWorkflowId) {
                const previousKey = RUN_PREFIX + resumeFromWorkflowId + "/receipts/" + target.kind + "/" + target.key + ".json";
                const previous = await store.get<MigrationReceipt>(previousKey);
                if (previous) {
                  if (previous.kind !== target.kind || previous.key !== target.key ||
                      !Number.isSafeInteger(previous.imported) || previous.imported < 0 ||
                      !isSqlTableCounts(previous.table_counts)) {
                    throw new Error("Prior SQL migration receipt is invalid for " + target.kind + " runtime " + target.key);
                  }
                  await store.put(receiptKey, JSON.stringify(previous));
                  return previous;
                }
              }

              const namespace = target.kind === "event" ? this.env.EVENT_RUNTIME : this.env.TEAM_RUNTIME!;
              const stub = namespace.get(namespace.idFromName(target.key));
              const headers = new Headers({
                Authorization: "Bearer " + this.env.RUNTIME_ADMIN_TOKEN,
                ...(target.kind === "event"
                  ? { "X-FieldView-Event-Key": target.key }
                  : { "X-FieldView-Team-Key": target.key }),
              });
              const response = await stub.fetch(new Request("https://fieldview-runtime/internal/admin/storage/migrate", {
                method: "POST", headers,
              }));
              const payload = await response.json().catch(() => null) as {
                imported?: unknown; alreadyMigrated?: unknown;
                migrationMarker?: unknown; tableCounts?: unknown;
              } | null;
              if (!response.ok) {
                throw new Error(target.kind + " runtime " + target.key +
                  " migration returned HTTP " + response.status);
              }
              if (!payload || !Number.isSafeInteger(payload.imported) || Number(payload.imported) < 0 ||
                  typeof payload.alreadyMigrated !== "boolean" || payload.migrationMarker !== true ||
                  !isSqlTableCounts(payload.tableCounts)) {
                throw new Error(target.kind + " runtime " + target.key + " returned an invalid migration receipt");
              }
              const receipt: MigrationReceipt = {
                kind: target.kind, key: target.key, imported: Number(payload.imported),
                already_migrated: payload.alreadyMigrated, table_counts: payload.tableCounts,
                completed_at: Date.now(),
              };
              await store.put(receiptKey, JSON.stringify(receipt));
              return receipt;
            });
            return {
              completed: receipts.length,
              imported_records: receipts.reduce((sum, receipt) => sum + receipt.imported, 0),
            };
          },
        );
        completed += result.completed;
        importedRecords += result.imported_records;
        await step.do("record-sql-storage-migration-progress-" + String(offset / BATCH_SIZE).padStart(4, "0"), async () => {
          const current = await store.get<MigrationRecord>(runKey) ?? initial;
          await store.put(runKey, JSON.stringify({
            ...current, status: "running", stage: "migrating",
            completed, imported_records: importedRecords, updated_at: Date.now(),
          }));
          return { completed, imported_records: importedRecords };
        });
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
        const receipts: MigrationReceipt[] = [];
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
            receipts.push(item.value as MigrationReceipt);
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
          imported_records: verifiedImported, table_counts: verifiedTableCounts, started_at: requestedAt,
          updated_at: completedAt, completed_at: completedAt, error: null,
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
