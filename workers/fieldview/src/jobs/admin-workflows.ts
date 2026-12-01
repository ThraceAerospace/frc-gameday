import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { dispatchRuntime } from "../runtime/runtime-dispatch.ts";
import { acquireRuntimeBootstrap } from "./runtime-bootstrap-acquisition.ts";
import { createDiscoveryServiceClient, type DiscoveryServiceClient } from "./discovery-client.ts";

interface AdministrativeWorkflowEnvironment extends RuntimeEnvironment {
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
interface AdministrativeWorkflowRecord {
  workflow_id: string; operation: AdministrativeWorkflowParameters["operation"]; year: number;
  status: "running" | "completed" | "completed_with_errors" | "failed" | "cancelled";
  phase: string; processed: number; total: number; started_at: number; updated_at: number;
  counts: Record<string, number>; errors: Array<{ key: string; detail: string; at: number }>;
  team_key?: string; event_key?: string; stage?: string; registered_events?: number;
  seeded_teams?: number; failed_teams?: number; historical_events_registered?: number;
  team_keys?: string[]; cursor?: number; active_team_key?: string | null; team_seed_requests_accepted?: number;
  event_refresh?: { status: number; requested: number; succeeded: number; failed: number; failed_endpoints: string[] };
}
interface EventDirectory { year: number; events: Array<{ key: string; start_date: string; end_date: string; timezone: string }> }
const json = (value: unknown) => JSON.stringify(value);
const recordKey = (id: string) => "admin/runtime-jobs/" + id + ".json";

async function read<T>(bucket: DiscoveryServiceClient, key: string): Promise<T | null> {
  return bucket.get<T>(key);
}
async function write(bucket: DiscoveryServiceClient, key: string, value: unknown): Promise<void> {
  await bucket.put(key, json(value));
}
async function dispatch(env: AdministrativeWorkflowEnvironment, kind: "team" | "event", key: string, action: string, body: Record<string, unknown> = {}, year?: number): Promise<Response> {
  const targetYear = year ?? (typeof body.year === "number" ? body.year : undefined);
  return dispatchRuntime(env, kind, key, action, body, targetYear);
}
function validTeam(key: unknown): key is string { return typeof key === "string" && /^frc\d+$/.test(key); }
function validEvent(key: unknown): key is string { return typeof key === "string" && /^[a-zA-Z0-9_-]+$/.test(key); }

abstract class AdministrativeWorkflowBase extends WorkflowEntrypoint<AdministrativeWorkflowEnvironment, AdministrativeWorkflowParameters> {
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

  protected async seedTeam(
    p: AdministrativeWorkflowParameters, step: WorkflowStep,
    update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>,
  ): Promise<AdministrativeWorkflowRecord> {
    const teamKey = p.teamKey!;
    if (!validTeam(teamKey)) throw new Error("Invalid team key");
    await step.do("dispatch-team-runtime-seed", async () => {
      const response = await dispatch(this.env, "team", teamKey, "seed", { year: p.year });
      if (!response.ok && response.status !== 202) throw new Error("TeamRuntime seed returned HTTP " + response.status);
      return { dispatched: true };
    });
    await update({ phase: "waiting-for-team-history" });
    const historyEndpoint = TBA_ENDPOINTS.teamEvents(teamKey, p.year);
    let snapshot: { events?: Array<Record<string, unknown>> | null } | null = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const state = await step.do("team-state-" + attempt, async () => {
        const response = await dispatch(this.env, "team", teamKey, "state", { year: p.year });
        if (!response.ok) throw new Error("TeamRuntime state returned HTTP " + response.status);
        return response.json() as Promise<{ endpoints?: Array<{ endpoint?: string; status?: string; last_fetched_at?: number | null; lastFetchedAt?: number | null }> }>;
      });
      const history = state.endpoints?.find((item) => item.endpoint === historyEndpoint);
      if (history?.status === "unavailable") throw new Error("Team event history is unavailable from TBA");
      if ((history?.last_fetched_at ?? history?.lastFetchedAt) != null) {
        const result = await step.do("team-season-snapshot", async () => {
          const response = await dispatch(this.env, "team", teamKey, "snapshot", { year: p.year });
          if (!response.ok) throw new Error("TeamRuntime snapshot returned HTTP " + response.status);
          return response.json() as Promise<{ events?: Array<Record<string, unknown>> | null }>;
        });
        snapshot = result;
        break;
      }
      await step.sleep("wait-team-history-" + attempt, "5 seconds");
    }
    if (!snapshot || !Array.isArray(snapshot.events)) throw new Error("Timed out waiting for TeamRuntime event history");
    const events = snapshot.events.filter((item) => validEvent(item.key));
    await update({ phase: "registering-team-events", total: events.length });
    let registered = 0;
    for (let offset = 0; offset < events.length; offset += 10) {
      const batch = events.slice(offset, offset + 10);
      const registeredInBatch = await step.do("register-team-events-" + offset, async () => {
        let count = 0;
        for (const item of batch) {
          const eventKey = String(item.key);
          const eventYear = Number(eventKey.slice(0, 4));
          if (!Number.isInteger(eventYear) || eventYear < 1992 || eventYear > 2200) continue;
          const response = await dispatch(this.env, "event", eventKey, "register", {}, eventYear);
          if (!response.ok) throw new Error("Event registration returned HTTP " + response.status);
          count += 1;
        }
        return count;
      });
      registered += registeredInBatch;
      await update({ processed: registered });
    }
    const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), recordKey(p.workflowId));
    const completed = { ...(current ?? initialRecord(p)), status: "completed" as const, phase: "complete",
      stage: "complete", team_key: teamKey, registered_events: registered, processed: registered, updated_at: Date.now() };
    await write(createDiscoveryServiceClient(this.env), recordKey(p.workflowId), completed);
    return completed;
  }

  protected async seedEventTeams(
    p: AdministrativeWorkflowParameters, step: WorkflowStep,
    update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>,
  ): Promise<AdministrativeWorkflowRecord> {
    const eventKey = p.eventKey!;
    if (!validEvent(eventKey)) throw new Error("Invalid event key");
    let latestRecord = initialRecord(p);
    // Acquire the event metadata + participant roster once, then publish that
    // exact bundle into EventRuntime before any team history fan-out begins.
    const bootstrap = await step.do("acquire-event-runtime-baseline", async () =>
      acquireRuntimeBootstrap(this.env, "event", eventKey, p.year, p.workflowId + ":event"));
    await step.do("bootstrap-event-runtime-baseline", async () => {
      const response = await dispatch(this.env, "event", eventKey, "bootstrap", { ...bootstrap }, p.year);
      if (!response.ok) throw new Error("EventRuntime bootstrap returned HTTP " + response.status);
      return response.json();
    });
    const eventRefresh = await step.do("refresh-event-runtime-resources", async () => {
      const response = await dispatch(this.env, "event", eventKey, "refresh", {}, p.year);
      const result = await response.json() as {
        requested?: number; succeeded?: number; failed?: number; failed_endpoints?: string[];
      };
      return {
        status: response.status,
        requested: Number(result.requested ?? 0),
        succeeded: Number(result.succeeded ?? 0),
        failed: Number(result.failed ?? 0),
        failed_endpoints: Array.isArray(result.failed_endpoints) ? result.failed_endpoints : [],
      };
    });
    latestRecord = await update({ phase: "refreshing-event-resources", event_refresh: eventRefresh }) ?? latestRecord;
    let teamKeys: string[] = [];
    for (let attempt = 0; attempt < 180; attempt += 1) {
      const result = await step.do("event-participants-" + attempt, async () => {
        const response = await dispatch(this.env, "event", eventKey, "participants", {}, p.year);
        if (response.status === 202) return { ready: false, team_keys: [] as string[] };
        if (!response.ok) throw new Error("EventRuntime participants returned HTTP " + response.status);
        return response.json() as Promise<{ ready: boolean; team_keys: string[] }>;
      });
      if (result.ready) { teamKeys = [...new Set(result.team_keys.filter(validTeam))]; break; }
      await step.sleep("wait-event-participants-" + attempt, "30 seconds");
    }
    if (!teamKeys.length) throw new Error("Timed out waiting for event participant roster");
    latestRecord = await update({ phase: "seeding-event-teams", total: teamKeys.length, team_keys: teamKeys }) ?? latestRecord;
    let processed = 0;
    for (let offset = 0; offset < teamKeys.length; offset += 100) {
      const batch = teamKeys.slice(offset, offset + 100);
      await step.do("dispatch-event-team-batch-" + offset, async () => {
        const results = await Promise.all(batch.map(async (teamKey) => {
          const response = await dispatch(this.env, "team", teamKey, "seed", { year: p.year });
          return { teamKey, ok: response.ok || response.status === 202, status: response.status };
        }));
        const failed = results.filter((item) => !item.ok);
        if (failed.length) throw new Error("TeamRuntime seed failed for " + failed.map((item) => item.teamKey + " (" + item.status + ")").join(", "));
        return results.length;
      });
      processed += batch.length;
      latestRecord = await update({ processed, team_seed_requests_accepted: processed }) ?? latestRecord;
    }

    // Seeding is not complete merely because the requests were accepted. Wait
    // for each participant's authoritative event-history resource before registering
    // the historical event identities associated with that team.
    processed = 0;
    const failedTeams = new Set<string>();
    const jobErrors: Array<{ key: string; detail: string; at: number }> = [];
    for (let offset = 0; offset < teamKeys.length; offset += 100) {
      const batch = teamKeys.slice(offset, offset + 100);
      for (let attempt = 0; attempt < 180; attempt += 1) {
        const result = await step.do("verify-participant-history-" + offset + "-" + attempt, async () => {
          const statuses = await Promise.all(batch.map(async (teamKey) => {
            const response = await dispatch(this.env, "team", teamKey, "state", {}, p.year);
            if (!response.ok) return { teamKey, ready: false, failed: false };
            const state = await response.json() as { endpoints?: Array<{ endpoint?: string; status?: string; last_fetched_at?: number | null; lastFetchedAt?: number | null }> };
            const endpoint = TBA_ENDPOINTS.teamEvents(teamKey, p.year);
            const source = state.endpoints?.find((item) => item.endpoint === endpoint);
            if (source?.status === "unavailable") return { teamKey, ready: true, failed: true };
            return { teamKey, ready: (source?.last_fetched_at ?? source?.lastFetchedAt) != null, failed: false };
          }));
          return statuses;
        });
        if (result.every((item) => item.ready)) {
          for (const item of result) {
            if (item.failed) {
              failedTeams.add(item.teamKey);
              jobErrors.push({ key: item.teamKey, detail: "Team event history is unavailable from TBA", at: Date.now() });
            }
          }
          processed = Math.min(teamKeys.length, offset + batch.length);
          latestRecord = await update({
            processed, seeded_teams: processed - failedTeams.size, failed_teams: failedTeams.size,
            errors: jobErrors.slice(-100),
          }) ?? latestRecord;
          break;
        }
        if (attempt === 179) throw new Error("Timed out waiting for participant team event histories");
        await step.sleep("wait-participant-history-" + offset + "-" + attempt, "5 seconds");
      }
    }
    const historicalEvents = new Set<string>();
    const successfulTeamKeys = teamKeys.filter((teamKey) => !failedTeams.has(teamKey));
    for (let offset = 0; offset < successfulTeamKeys.length; offset += 100) {
      const batch = successfulTeamKeys.slice(offset, offset + 100);
      const history = await step.do("read-participant-histories-" + offset, async () => {
        const results = await Promise.all(batch.map(async (teamKey) => {
          const response = await dispatch(this.env, "team", teamKey, "snapshot", {}, p.year);
          if (!response.ok) throw new Error("TeamRuntime snapshot failed for " + teamKey);
          const snapshot = await response.json() as { events?: Array<Record<string, unknown>> | null };
          return (snapshot.events ?? []).flatMap((item) => validEvent(item.key) ? [item.key] : []);
        }));
        return results.flat();
      });
      for (const eventKey of history) historicalEvents.add(eventKey);
    }
    const historical = [...historicalEvents];
    let historicalRegistered = 0;
    for (let offset = 0; offset < historical.length; offset += 10) {
      const batch = historical.slice(offset, offset + 10);
      const registeredInBatch = await step.do("register-participant-history-" + offset, async () => {
        let count = 0;
        for (const key of batch) {
          const eventYear = Number(key.slice(0, 4));
          if (!Number.isInteger(eventYear) || eventYear < 1992 || eventYear > 2200) continue;
          const response = await dispatch(this.env, "event", key, "register", {}, eventYear);
          if (!response.ok) throw new Error("Unable to register historical event " + key);
          count += 1;
        }
        return count;
      });
      historicalRegistered += registeredInBatch;
    }
    const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), recordKey(p.workflowId)) ?? latestRecord;
    const completed = { ...current,
      status: failedTeams.size > 0 || eventRefresh.failed > 0 ? "completed_with_errors" as const : "completed" as const,
      phase: "complete", stage: "complete", event_key: eventKey, team_keys: teamKeys, cursor: processed,
      seeded_teams: processed - failedTeams.size, failed_teams: failedTeams.size,
      historical_events_registered: historicalRegistered, errors: jobErrors.slice(-100),
      processed, updated_at: Date.now() };
    await write(createDiscoveryServiceClient(this.env), recordKey(p.workflowId), completed);
    return completed;
  }

  protected async rebuildTeamSeasonAnalytics(
    p: AdministrativeWorkflowParameters, step: WorkflowStep,
    update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>,
  ): Promise<AdministrativeWorkflowRecord> {
    const eventKey = p.eventKey!;
    if (!validEvent(eventKey) || !eventKey.startsWith(String(p.year))) {
      throw new Error("A valid event key matching the selected season is required");
    }

    // Read the already-published EventState roster. This is deliberately a
    // read-only lookup: the recovery operation must not reacquire TBA data.
    const teamKeys = await step.do("read-event-team-roster", async () => {
      const response = await dispatch(this.env, "event", eventKey, "snapshot", {}, p.year);
      if (!response.ok) throw new Error("EventRuntime state returned HTTP " + response.status);
      const state = await response.json() as { teams?: Array<{ key?: unknown }> | null };
      if (!Array.isArray(state.teams)) throw new Error("EventState does not contain a published team roster");
      return [...new Set(state.teams.map((team) => team?.key).filter(validTeam))].sort();
    });
    if (teamKeys.length === 0) throw new Error("EventState contains no valid participant teams");

    await update({ phase: "rebuilding-team-season-analytics", total: teamKeys.length, team_keys: teamKeys });
    let processed = 0;
    let published = 0;
    const errors: Array<{ key: string; detail: string; at: number }> = [];
    for (let offset = 0; offset < teamKeys.length; offset += 6) {
      const batch = teamKeys.slice(offset, offset + 6);
      const outcomes = await step.do("rebuild-team-season-analytics-" + offset, async () =>
        Promise.all(batch.map(async (teamKey) => {
          try {
            const response = await dispatch(this.env, "team", teamKey, "season-analytics-refresh", {}, p.year);
            return { key: teamKey, ok: response.ok, status: response.status };
          } catch (error) {
            return { key: teamKey, ok: false, status: 502,
              detail: error instanceof Error ? error.message : String(error) };
          }
        })),
      );
      for (const outcome of outcomes) {
        if (outcome.ok) published += 1;
        else errors.push({
          key: outcome.key,
          detail: outcome.detail ?? "Season analytics refresh returned HTTP " + outcome.status,
          at: Date.now(),
        });
      }
      processed += batch.length;
      await update({
        phase: "rebuilding-team-season-analytics",
        processed,
        counts: { teams_total: teamKeys.length, season_analytics_published: published, season_analytics_failed: errors.length },
        errors: errors.slice(-100),
      });
    }

    const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), recordKey(p.workflowId));
    const completed: AdministrativeWorkflowRecord = {
      ...(current ?? initialRecord(p)),
      status: errors.length ? "completed_with_errors" : "completed",
      phase: "complete", stage: "complete", event_key: eventKey, team_keys: teamKeys,
      processed, total: teamKeys.length,
      counts: { teams_total: teamKeys.length, season_analytics_published: published, season_analytics_failed: errors.length },
      errors: errors.slice(-100), updated_at: Date.now(),
    };
    await write(createDiscoveryServiceClient(this.env), recordKey(p.workflowId), completed);
    return completed;
  }

  protected async ingestSeason(
    p: AdministrativeWorkflowParameters, step: WorkflowStep,
    update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>,
  ): Promise<AdministrativeWorkflowRecord> {
    const events = await read<EventDirectory>(createDiscoveryServiceClient(this.env), "discovery/events/" + p.year + ".json");
    const teams = await read<string[]>(createDiscoveryServiceClient(this.env), "registry/teams/" + p.year + ".json");
    if (!events || events.year !== p.year || !Array.isArray(events.events) || !Array.isArray(teams) || !teams.length) {
      throw new Error("Complete event and team discovery for " + p.year + " before season readiness");
    }
    const teamKeys = [...new Set(teams.filter(validTeam))];
    const eventKeys = [...new Set(events.events.map((item) => item.key).filter(validEvent))];
    if (!teamKeys.length || !eventKeys.length) throw new Error("Discovered season inventory is empty");

    const teamWorkflow = this.env.TEAM_SEASON_READINESS;
    const eventWorkflow = this.env.EVENT_SEASON_READINESS;
    if (!teamWorkflow || !eventWorkflow) {
      throw new Error("Season readiness Workflow bindings are unavailable");
    }

    const requestedAt = Date.now();
    const teamWorkflowId = p.workflowId + "-team-readiness";
    const eventWorkflowId = p.workflowId + "-event-readiness";
    await update({
      phase: "dispatching-season-readiness",
      total: teamKeys.length + eventKeys.length,
      counts: {
        teams_discovered: teamKeys.length,
        events_discovered: eventKeys.length,
        readiness_workflows_dispatched: 0,
      },
    });

    // Season Ingest is a convenience launcher only. The independent,
    // year-scoped readiness Workflows inspect their own entities and dispatch
    // refreshes; this Workflow must not poll for TeamState/EventState completion.
    const outcomes = await step.do("dispatch-independent-season-readiness", async () => {
      const results = await Promise.allSettled([
        teamWorkflow.create({
          id: teamWorkflowId,
          params: { year: p.year, requestedAt },
        }),
        eventWorkflow.create({
          id: eventWorkflowId,
          params: { year: p.year, requestedAt },
        }),
      ]);
      return results.map((result, index) => ({
        kind: index === 0 ? "team" : "event",
        workflow_id: index === 0 ? teamWorkflowId : eventWorkflowId,
        ok: result.status === "fulfilled",
        error: result.status === "rejected"
          ? (result.reason instanceof Error ? result.reason.message : String(result.reason)).slice(0, 400)
          : null,
      }));
    });

    const errors = outcomes.filter((item) => !item.ok).map((item) => ({
      key: item.kind,
      detail: item.error ?? "Unable to dispatch season readiness Workflow",
      at: Date.now(),
    }));
    const counts = {
      teams_discovered: teamKeys.length,
      events_discovered: eventKeys.length,
      readiness_workflows_dispatched: outcomes.filter((item) => item.ok).length,
    };
    const current = await read<AdministrativeWorkflowRecord>(createDiscoveryServiceClient(this.env), recordKey(p.workflowId));
    const completed: AdministrativeWorkflowRecord = {
      ...(current ?? initialRecord(p)),
      status: errors.length ? "completed_with_errors" : "completed",
      phase: "readiness-dispatched",
      processed: counts.readiness_workflows_dispatched,
      total: 2,
      counts,
      errors,
      updated_at: Date.now(),
    };
    await write(createDiscoveryServiceClient(this.env), recordKey(p.workflowId), {
      ...completed,
      readiness_workflows: outcomes,
    });
    return completed;
  }
}

export class TeamSeedWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "team-seed");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>) {
    return this.seedTeam(p, step, update);
  }
}

export class EventTeamSeedWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "event-team-seed");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>) {
    return this.seedEventTeams(p, step, update);
  }
}

export class TeamSeasonAnalyticsWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "team-season-analytics");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>) {
    return this.rebuildTeamSeasonAnalytics(p, step, update);
  }
}

export class SeasonIngestWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "season-ingest");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: (patch: Partial<AdministrativeWorkflowRecord>) => Promise<AdministrativeWorkflowRecord | null>) {
    return this.ingestSeason(p, step, update);
  }
}

function initialRecord(p: AdministrativeWorkflowParameters): AdministrativeWorkflowRecord {
  return { workflow_id: p.workflowId, operation: p.operation, year: p.year, status: "running",
    phase: "starting", stage: "starting", processed: 0, total: 0, started_at: p.requestedAt, updated_at: p.requestedAt,
    ...(p.teamKey ? { team_key: p.teamKey } : {}),
    ...(p.eventKey ? { event_key: p.eventKey, ...(p.operation === "event-team-seed" ? { seeded_teams: 0, failed_teams: 0, historical_events_registered: 0 } : { team_keys: [] }) } : {}),
    counts: {}, errors: [] };
}
