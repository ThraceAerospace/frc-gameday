import { createDiscoveryServiceClient } from "./discovery-client.ts";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";
import { acquireRuntimeBootstrap } from "./runtime-bootstrap-acquisition.ts";

import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import {
  AdministrativeWorkflowBase,
  type AdministrativeWorkflowParameters,
  type AdministrativeWorkflowRecord,
  type AdministrativeWorkflowUpdate,
  dispatch, read, write, recordKey, initialRecord, validTeam, validEvent,
} from "./admin-workflow-base.ts";

export class EventTeamSeedWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "event-team-seed");
  }
  protected progressFields(_current: AdministrativeWorkflowRecord, patch: Partial<AdministrativeWorkflowRecord>) {
    return patch.processed === undefined ? {} : { cursor: patch.processed };
  }

  protected failureFields(current: AdministrativeWorkflowRecord) {
    return { failed_teams: Math.max(0, current.total - (current.seeded_teams ?? 0)) };
  }

  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: AdministrativeWorkflowUpdate) {
    return this.seedEventTeams(p, step, update);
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
}
