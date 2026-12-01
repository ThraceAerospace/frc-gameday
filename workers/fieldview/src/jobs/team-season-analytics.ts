import { createDiscoveryServiceClient } from "./discovery-client.ts";

import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import {
  AdministrativeWorkflowBase,
  type AdministrativeWorkflowParameters,
  type AdministrativeWorkflowRecord,
  type AdministrativeWorkflowUpdate,
  dispatch, read, write, recordKey, initialRecord, validEvent, validTeam,
} from "./admin-workflow-base.ts";

export class TeamSeasonAnalyticsWorkflow extends AdministrativeWorkflowBase {
  async run(event: WorkflowEvent<AdministrativeWorkflowParameters>, step: WorkflowStep): Promise<AdministrativeWorkflowRecord> {
    return this.runOperation(event, step, "team-season-analytics");
  }
  protected execute(p: AdministrativeWorkflowParameters, step: WorkflowStep, update: AdministrativeWorkflowUpdate) {
    return this.rebuildTeamSeasonAnalytics(p, step, update);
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
}
