import { createDiscoveryServiceClient } from "./discovery-client.ts";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";

import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import {
  AdministrativeWorkflowBase,
  type AdministrativeWorkflowParameters,
  type AdministrativeWorkflowRecord,
  type AdministrativeWorkflowUpdate,
  dispatch, read, write, recordKey, initialRecord, validTeam, validEvent,
} from "./admin-workflow-base.ts";

export class TeamSeedWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "team-seed");
  }
  protected progressFields(_current: AdministrativeWorkflowRecord, patch: Partial<AdministrativeWorkflowRecord>) {
    return patch.processed === undefined ? {} : { registered_events: patch.processed };
  }

  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: AdministrativeWorkflowUpdate) {
    return this.seedTeam(p, step, update);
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
}
