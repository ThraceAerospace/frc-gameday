import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { D1RecordStore, type D1RecordStorage } from "../runtime/d1-record-store.ts";

export type AnalyticsExecutionStatus = "running" | "retry_scheduled" | "completed" | "failed";

export interface AnalyticsExecutionRecord {
  execution_id: string;
  event_key: string;
  retry_key: string;
  workflow_id: string;
  affected_team_keys: string[] | null;
  requested_at: number;
  started_at: number;
  updated_at: number;
  completed_at: number | null;
  attempt: number;
  status: AnalyticsExecutionStatus;
  retry_workflow_id?: string;
  next_retry_at?: number;
  source_revision?: number;
  outcome?: {
    registered_team_count?: number;
    recalculated_team_count?: number;
    retained_team_result_count?: number;
    published_team_result_count?: number;
    acknowledged_team_result_count?: number;
  };
  error_class?: string;
}

const PREFIX = "system/analytics-executions/";
const RECOVERY_PREFIX = "system/analytics-execution-recovery/";
const MAX_ATTEMPTS = 2;
const STALE_ANALYTICS_WORKFLOW_MS = 15 * 60_000;

function validRecord(value: unknown): value is AnalyticsExecutionRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Partial<AnalyticsExecutionRecord>;
  return typeof record.execution_id === "string" &&
    typeof record.event_key === "string" &&
    typeof record.retry_key === "string" &&
    typeof record.workflow_id === "string" &&
    (record.affected_team_keys === null || Array.isArray(record.affected_team_keys)) &&
    Number.isSafeInteger(record.requested_at) &&
    Number.isSafeInteger(record.started_at) &&
    Number.isSafeInteger(record.updated_at) &&
    (record.completed_at === null || Number.isSafeInteger(record.completed_at)) &&
    Number.isSafeInteger(record.attempt) &&
    ["running", "retry_scheduled", "completed", "failed"].includes(String(record.status));
}

/** Earliest time at which the coordinator should inspect this nonterminal execution. */
function recoveryDueAt(record: AnalyticsExecutionRecord): number | null {
  if (record.status === "running") return record.updated_at + STALE_ANALYTICS_WORKFLOW_MS;
  if (record.status === "retry_scheduled") return record.updated_at;
  if (record.status === "failed" && record.attempt < MAX_ATTEMPTS &&
      Number.isSafeInteger(record.next_retry_at)) return record.next_retry_at!;
  return null;
}

function recoveryKey(record: AnalyticsExecutionRecord): string | null {
  const dueAt = recoveryDueAt(record);
  if (dueAt === null) return null;
  return RECOVERY_PREFIX + String(dueAt).padStart(16, "0") + "/" +
    encodeURIComponent(record.execution_id) + ".json";
}

/** Typed execution ledger with a compact index containing only recoverable work. */
export class AnalyticsExecutionRepository {
  private readonly storage: D1RecordStorage;

  constructor(storage: D1RecordStorage) {
    this.storage = storage;
  }

  static fromEnvironment(env: RuntimeEnvironment): AnalyticsExecutionRepository {
    const storage = env.DISCOVERY_STORAGE ?? (env.DB ? new D1RecordStore(env.DB) : null);
    if (!storage) throw new Error("System Records D1 storage is unavailable");
    return new AnalyticsExecutionRepository(storage);
  }

  static key(executionId: string): string {
    return PREFIX + encodeURIComponent(executionId) + ".json";
  }

  async get(executionId: string): Promise<AnalyticsExecutionRecord | null> {
    const raw = await this.storage.get<string>(AnalyticsExecutionRepository.key(executionId));
    if (typeof raw !== "string") return null;
    try {
      const value: unknown = JSON.parse(raw);
      return validRecord(value) ? value : null;
    } catch {
      return null;
    }
  }

  async start(input: {
    executionId: string;
    eventKey: string;
    retryKey: string;
    workflowId: string;
    affectedTeamKeys: string[] | null;
    requestedAt: number;
    attempt: number;
    now?: number;
  }): Promise<AnalyticsExecutionRecord> {
    const previous = await this.get(input.executionId);
    const now = input.now ?? Date.now();
    const record: AnalyticsExecutionRecord = {
      execution_id: input.executionId,
      event_key: input.eventKey,
      retry_key: input.retryKey,
      workflow_id: input.workflowId,
      affected_team_keys: input.affectedTeamKeys,
      requested_at: input.requestedAt,
      started_at: previous?.started_at ?? now,
      updated_at: now,
      completed_at: null,
      attempt: Math.max(0, Math.min(MAX_ATTEMPTS, input.attempt)),
      status: "running",
    };
    await this.write(record, previous ?? undefined);
    return record;
  }

  async retryScheduled(executionId: string, workflowId: string, expectedWorkflowId?: string, now = Date.now()): Promise<void> {
    const current = await this.get(executionId);
    if (!current || current.status === "completed" || (expectedWorkflowId && current.workflow_id !== expectedWorkflowId)) return;
    await this.write({
      ...current,
      status: "retry_scheduled",
      retry_workflow_id: workflowId,
      next_retry_at: now,
      updated_at: now,
      completed_at: null,
    }, current);
  }

  async complete(
    executionId: string,
    outcome: AnalyticsExecutionRecord["outcome"],
    sourceRevision?: number,
    expectedWorkflowId?: string,
    now = Date.now(),
  ): Promise<void> {
    const current = await this.get(executionId);
    if (!current || (expectedWorkflowId && current.workflow_id !== expectedWorkflowId)) return;
    await this.write({
      ...current,
      status: "completed",
      updated_at: now,
      completed_at: now,
      ...(Number.isSafeInteger(sourceRevision) ? { source_revision: sourceRevision } : {}),
      ...(outcome ? { outcome } : {}),
      retry_workflow_id: undefined,
      next_retry_at: undefined,
      error_class: undefined,
    }, current);
  }

  async fail(executionId: string, error: unknown, expectedWorkflowId?: string, now = Date.now()): Promise<void> {
    const current = await this.get(executionId);
    if (!current || current.status === "completed" || (expectedWorkflowId && current.workflow_id !== expectedWorkflowId)) return;
    const delay = current.attempt === 0 ? 5 * 60_000 : current.attempt === 1 ? 15 * 60_000 : undefined;
    await this.write({
      ...current,
      status: "failed",
      updated_at: now,
      completed_at: delay === undefined ? now : null,
      ...(delay === undefined ? { next_retry_at: undefined } : { next_retry_at: now + delay }),
      error_class: error instanceof Error && error.name ? error.name.slice(0, 80) : "Error",
    }, current);
  }

  /** Lists recoverable executions only; completed and exhausted history stays in the ledger. */
  async list(limit = 1000, now = Date.now()): Promise<AnalyticsExecutionRecord[]> {
    const endBefore = RECOVERY_PREFIX + String(now + 1).padStart(16, "0") + "/";
    const index = await this.storage.list<string>({
      prefix: RECOVERY_PREFIX,
      endBefore,
      limit: Math.max(1, Math.min(1000, limit)),
    });
    const executionIds: string[] = [];
    for (const raw of index.values()) {
      if (typeof raw !== "string") continue;
      try {
        const marker = JSON.parse(raw) as { execution_id?: unknown };
        if (typeof marker.execution_id === "string") executionIds.push(marker.execution_id);
      } catch {
        // A malformed index entry is skipped; it cannot block bounded recovery.
      }
    }
    const records = await Promise.all(executionIds.map((id) => this.get(id)));
    return records.filter((record): record is AnalyticsExecutionRecord =>
      record !== null && recoveryDueAt(record) !== null,
    ).sort((a, b) =>
      recoveryDueAt(a)! - recoveryDueAt(b)! || a.execution_id.localeCompare(b.execution_id),
    );
  }

  private async write(record: AnalyticsExecutionRecord, previous?: AnalyticsExecutionRecord): Promise<void> {
    const previousIndexKey = previous ? recoveryKey(previous) : null;
    const nextIndexKey = recoveryKey(record);
    const entries: Array<readonly [string, string]> = [
      [AnalyticsExecutionRepository.key(record.execution_id), JSON.stringify(record)],
    ];
    if (nextIndexKey) {
      entries.push([nextIndexKey, JSON.stringify({ execution_id: record.execution_id })]);
    }
    const deletes = previousIndexKey && previousIndexKey !== nextIndexKey ? [previousIndexKey] : [];
    if (this.storage.putMany) {
      // D1 batches keep the primary ledger and recovery index transactionally consistent.
      await this.storage.putMany(entries, deletes);
      return;
    }
    // Isolated test adapters may not implement batching; production D1 always does.
    await this.storage.put(entries[0][0], entries[0][1]);
    for (const key of deletes) await this.storage.delete(key);
    if (nextIndexKey) await this.storage.put(nextIndexKey, entries[1][1]);
  }
}
