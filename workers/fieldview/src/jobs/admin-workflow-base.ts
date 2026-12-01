import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { dispatchRuntime } from "../runtime/runtime-dispatch.ts";
import { createDiscoveryServiceClient, type DiscoveryServiceClient } from "./discovery-client.ts";

export interface AdministrativeWorkflowEnvironment extends RuntimeEnvironment {
  EVENT_SEASON_READINESS?: Workflow;
  TEAM_SEASON_READINESS?: Workflow;
}
export interface AdministrativeWorkflowParameters {
  operation: "team-seed" | "event-team-seed" | "team-season-analytics" | "season-ingest";
  workflowId: string;
  year: number;
  requestedAt: number;
  teamKey?: string;
  eventKey?: string;
}
export interface AdministrativeWorkflowRecord {
  workflow_id: string; operation: AdministrativeWorkflowParameters["operation"]; year: number;
  status: "running" | "completed" | "completed_with_errors" | "failed" | "cancelled";
  phase: string; processed: number; total: number; started_at: number; updated_at: number;
  counts: Record<string, number>; errors: Array<{ key: string; detail: string; at: number }>;
  team_key?: string; event_key?: string; stage?: string; registered_events?: number;
  seeded_teams?: number; failed_teams?: number; historical_events_registered?: number;
  team_keys?: string[]; cursor?: number; active_team_key?: string | null; team_seed_requests_accepted?: number;
  event_refresh?: { status: number; requested: number; succeeded: number; failed: number; failed_endpoints: string[] };
}
export type AdministrativeWorkflowUpdate = (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>;
export interface EventDirectory { year: number; events: Array<{ key: string; start_date: string; end_date: string; timezone: string }> }
const json = (value: unknown) => JSON.stringify(value);
export const recordKey = (id: string) => "admin/runtime-jobs/" + id + ".json";

export async function read<T>(bucket: DiscoveryServiceClient, key: string): Promise<T | null> {
  return bucket.get<T>(key);
}
export async function write(bucket: DiscoveryServiceClient, key: string, value: unknown): Promise<void> {
  await bucket.put(key, json(value));
}
export async function dispatch(env: AdministrativeWorkflowEnvironment, kind: "team" | "event", key: string, action: string, body: Record<string, unknown> = {}, year?: number): Promise<Response> {
  const targetYear = year ?? (typeof body.year === "number" ? body.year : undefined);
  return dispatchRuntime(env, kind, key, action, body, targetYear);
}
export function validTeam(key: unknown): key is string { return typeof key === "string" && /^frc\d+$/.test(key); }
export function validEvent(key: unknown): key is string { return typeof key === "string" && /^[a-zA-Z0-9_-]+$/.test(key); }

export abstract class AdministrativeWorkflowBase extends WorkflowEntrypoint<AdministrativeWorkflowEnvironment, AdministrativeWorkflowParameters> {
  protected abstract execute(
    p: AdministrativeWorkflowParameters,
    step: WorkflowStep,
    update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>,
  ): Promise<AdministrativeWorkflowRecord>;

  protected async runOperation(
    event: WorkflowEvent<AdministrativeWorkflowParameters>,
    step: WorkflowStep,
    operation: AdministrativeWorkflowParameters["operation"],
  ): Promise<AdministrativeWorkflowRecord> {
    const p = { ...event.payload, operation };
    const key = recordKey(p.workflowId);
    const initial = await step.do("ensure-administrative-workflow-job", async () => {
      const store = createDiscoveryServiceClient(this.env);
      const stored = await read<AdministrativeWorkflowRecord>(store, key);
      if (stored) {
        if (stored.workflow_id !== p.workflowId || stored.operation !== p.operation || stored.year !== p.year) {
          throw new Error("Runtime admin job record does not match workflow payload");
        }
        return stored;
      }
      // Workflow creation and D1 record visibility are not assumed to be atomic.
      // The immutable Workflow payload is sufficient to recover the initial record.
      const recovered = initialRecord(p);
      await write(store, key, recovered);
      return recovered;
    });
    let latest = initial;
    const update = async (patch: Partial<AdministrativeWorkflowRecord>) => {
      const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), key) ?? latest;
      if (current.status !== "running") return current;
      const next = {
        ...current, ...patch,
        ...(patch.phase === undefined ? {} : { stage: patch.phase }),
        ...(current.operation === "event-team-seed" && patch.processed !== undefined
          ? { cursor: patch.processed } : {}),
        ...(current.operation === "team-seed" && patch.processed !== undefined
          ? { registered_events: patch.processed } : {}),
        updated_at: Date.now(),
      };
      await write(createDiscoveryServiceClient(this.env), key, next);
      latest = next;
      return next;
    };
    const fail = async (detail: string) => {
      const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), key) ?? latest;
      if (current.status === "running") {
        const failed = {
        ...current, status: "failed" as const, phase: "failed", stage: "failed", updated_at: Date.now(),
        ...(current.operation === "event-team-seed"
          ? { failed_teams: Math.max(0, current.total - (current.seeded_teams ?? 0)) } : {}),
        errors: [...current.errors, { key: p.workflowId, detail: detail.slice(0, 400), at: Date.now() }].slice(-100),
        };
        await write(createDiscoveryServiceClient(this.env), key, failed);
        latest = failed;
      }
    };
    try {
      return await this.execute(p, step, update);
    } catch (error) {
      await fail(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
}

export function initialRecord(p: AdministrativeWorkflowParameters): AdministrativeWorkflowRecord {
  return { workflow_id: p.workflowId, operation: p.operation, year: p.year, status: "running",
    phase: "starting", stage: "starting", processed: 0, total: 0, started_at: p.requestedAt, updated_at: p.requestedAt,
    ...(p.teamKey ? { team_key: p.teamKey } : {}),
    ...(p.eventKey ? { event_key: p.eventKey, ...(p.operation === "event-team-seed" ? { seeded_teams: 0, failed_teams: 0, historical_events_registered: 0 } : { team_keys: [] }) } : {}),
    counts: {}, errors: [] };
}
