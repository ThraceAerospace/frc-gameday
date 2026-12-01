import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const jobsDir = new URL("../../src/jobs/", import.meta.url);
const read = (name) => readFile(new URL(name, jobsDir), "utf8");
const [base, teamSeed, eventTeamSeed, teamAnalytics, seasonIngest, exportsSource, jobsSource, wranglerSource] =
  await Promise.all([
    read("admin-workflow-base.ts"),
    read("team-seed.ts"),
    read("event-team-seed.ts"),
    read("team-season-analytics.ts"),
    read("season-ingest.ts"),
    read("admin-workflows.ts"),
    read("index.ts"),
    readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"),
  ]);

test("dedicated administrative workflows recover their initial record from the immutable payload", () => {
  const start = base.indexOf('step.do("ensure-administrative-workflow-job"');
  const end = base.indexOf("let latest = initial;", start);
  assert.ok(start >= 0 && end > start, "startup must ensure the job record before dispatching work");
  const ensure = base.slice(start, end);
  assert.match(ensure, /read<AdministrativeWorkflowRecord>\(store, key\)/);
  assert.match(ensure, /stored\.workflow_id !== p\.workflowId/);
  assert.match(ensure, /stored\.operation !== p\.operation/);
  assert.match(ensure, /stored\.year !== p\.year/);
  assert.match(ensure, /const recovered = initialRecord\(p\)/);
  assert.match(ensure, /await write\(store, key, recovered\)/);
});

test("each administrative Workflow is implemented in its own module and owns one responsibility", () => {
  const expected = [
    [teamSeed, "TeamSeedWorkflow", "team-seed", "seedTeam"],
    [eventTeamSeed, "EventTeamSeedWorkflow", "event-team-seed", "seedEventTeams"],
    [teamAnalytics, "TeamSeasonAnalyticsWorkflow", "team-season-analytics", "rebuildTeamSeasonAnalytics"],
    [seasonIngest, "SeasonIngestWorkflow", "season-ingest", "ingestSeason"],
  ];
  for (const [source, className, operation, method] of expected) {
    assert.ok(source.includes(`return this.${method}(p, step, update)`), className + " must delegate to its operation handler");
    assert.ok(source.includes(`runOperation(event, step, "${operation}")`), className + " must delegate to its operation handler");
    assert.match(source, new RegExp("return this\." + method + "\(p, step, update\)"));
  }
  assert.match(exportsSource, /export \{ TeamSeedWorkflow \}/);
  assert.match(exportsSource, /export \{ EventTeamSeedWorkflow \}/);
  assert.match(exportsSource, /export \{ TeamSeasonAnalyticsWorkflow \}/);
  assert.match(exportsSource, /export \{ SeasonIngestWorkflow \}/);
  assert.doesNotMatch(base, /seedEventTeams|rebuildTeamSeasonAnalytics|ingestSeason|seedTeam/);
});

test("event-team seeding bootstraps EventRuntime before it fans out participant teams", () => {
  assert.match(eventTeamSeed, /acquireRuntimeBootstrap\(this\.env, "event", eventKey, p\.year/);
  const bootstrap = eventTeamSeed.indexOf('step.do("bootstrap-event-runtime-baseline"');
  const refresh = eventTeamSeed.indexOf('step.do("refresh-event-runtime-resources"');
  const participants = eventTeamSeed.indexOf('step.do("event-participants-"');
  const teamFanout = eventTeamSeed.indexOf('step.do("dispatch-event-team-batch-"');
  assert.ok(bootstrap >= 0 && refresh > bootstrap && participants > refresh && teamFanout > participants);
  assert.match(eventTeamSeed, /EventRuntime bootstrap returned HTTP/);
  assert.match(eventTeamSeed, /event_refresh: eventRefresh/);
});

test("administrative workflow progress retains its latest in-memory record if a D1 read misses", () => {
  assert.match(base, /let latest = initial;/);
  assert.match(base, /read<AdministrativeWorkflowRecord>\(createDiscoveryServiceClient\(this\.env\), key\) \?\? latest/);
  assert.match(base, /latest = next;/);
  assert.match(base, /latest = failed;/);
});

test("team season analytics recovery uses the published event roster and explicit TeamRuntime cache commands", () => {
  assert.match(teamAnalytics, /dispatch\(this\.env, "event", eventKey, "snapshot"/);
  assert.match(teamAnalytics, /state\.teams/);
  assert.match(teamAnalytics, /dispatch\(this\.env, "team", teamKey, "season-analytics-refresh"/);
  assert.match(teamAnalytics, /rebuild-team-season-analytics-/);
  assert.match(teamAnalytics, /completed_with_errors/);
  assert.doesNotMatch(teamAnalytics, /acquireRuntimeBootstrap|participants/);
});

test("Jobs dispatches each operation to its dedicated Workflow binding", () => {
  for (const binding of ["TEAM_SEED_WORKFLOW", "EVENT_TEAM_SEED_WORKFLOW", "TEAM_SEASON_ANALYTICS_WORKFLOW", "SEASON_INGEST_WORKFLOW"]) {
    assert.match(jobsSource, new RegExp(binding));
  }
  assert.doesNotMatch(jobsSource, /RUNTIME_ADMIN\s*:/);
  assert.doesNotMatch(jobsSource, /env\.RUNTIME_ADMIN\b/);
  for (const name of ["team-seed", "event-team-seed", "team-season-analytics", "season-ingest"]) {
    assert.match(wranglerSource, new RegExp('name = "' + name + '"'));
  }
  assert.doesNotMatch(wranglerSource, /name = "runtime-admin"/);
});
