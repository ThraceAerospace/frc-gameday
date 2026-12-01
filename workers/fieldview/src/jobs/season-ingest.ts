import { createDiscoveryServiceClient } from "./discovery-client.ts";

import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import {
  AdministrativeWorkflowBase,
  type AdministrativeWorkflowParameters,
  type AdministrativeWorkflowRecord,
  type AdministrativeWorkflowUpdate,
  dispatch, read, write, recordKey, initialRecord, validTeam, validEvent,
  type EventDirectory,
} from "./admin-workflow-base.ts";

export class SeasonIngestWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "season-ingest");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: AdministrativeWorkflowUpdate) {
    return this.ingestSeason(p, step, update);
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
