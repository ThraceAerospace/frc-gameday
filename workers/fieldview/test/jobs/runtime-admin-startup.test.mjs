import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/jobs/admin-workflows.ts", import.meta.url), "utf8");
const jobsSource = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");
const wranglerSource = await readFile(new URL("../../wrangler.toml", import.meta.url), "utf8");

test("dedicated administrative workflows recover their initial record from the immutable payload", () => {
  const start = source.indexOf('step.do("ensure-administrative-workflow-job"');
  const end = source.indexOf("let latest = initial;", start);
  assert.ok(start >= 0 && end > start, "startup must ensure the job record before dispatching work");
  const ensure = source.slice(start, end);
  assert.match(ensure, /read<AdministrativeWorkflowRecord>\(store, key\)/);
  assert.match(ensure, /stored\.workflow_id !== p\.workflowId/);
  assert.match(ensure, /stored\.operation !== p\.operation/);
  assert.match(ensure, /stored\.year !== p\.year/);
  assert.match(ensure, /const recovered = initialRecord\(p\)/);
  assert.match(ensure, /await write\(store, key, recovered\)/);
});

test("each administrative Workflow entrypoint owns exactly one operation", () => {
  const expected = [
    ["TeamSeedWorkflow", "team-seed", "seedTeam"],
    ["EventTeamSeedWorkflow", "event-team-seed", "seedEventTeams"],
    ["TeamSeasonAnalyticsWorkflow", "team-season-analytics", "rebuildTeamSeasonAnalytics"],
    ["SeasonIngestWorkflow", "season-ingest", "ingestSeason"],
  ];
  for (const [className, operation, method] of expected) {
    const start = source.indexOf("export class " + className + " ");
    assert.ok(start >= 0, className + " must be exported");
    const next = source.indexOf("\nexport class ", start + 1);
    const block = source.slice(start, next < 0 ? source.length : next);
    assert.match(block, new RegExp('runOperation\\(event, step, "' + operation + '"\\)'));
    assert.match(block, new RegExp("return this\\." + method + "\\(p, step, update\\)"));
  }
  assert.doesNotMatch(source, /export class RuntimeAdminWorkflow/);
  assert.doesNotMatch(source, /p\.operation === "team-seed".*p\.operation === "event-team-seed"/s);
});

test("event-team seeding bootstraps EventRuntime before it fans out participant teams", () => {
  assert.match(source, /acquireRuntimeBootstrap\(this\.env, "event", eventKey, p\.year/);
  const seedStart = source.indexOf("protected async seedEventTeams(");
  const seedEnd = source.indexOf("protected async rebuildTeamSeasonAnalytics(", seedStart);
  const seed = source.slice(seedStart, seedEnd);
  const bootstrap = seed.indexOf('step.do("bootstrap-event-runtime-baseline"');
  const refresh = seed.indexOf('step.do("refresh-event-runtime-resources"');
  const participants = seed.indexOf('step.do("event-participants-"');
  const teamFanout = seed.indexOf('step.do("dispatch-event-team-batch-"');
  assert.ok(bootstrap >= 0 && refresh > bootstrap && participants > refresh && teamFanout > participants);
  assert.match(seed, /EventRuntime bootstrap returned HTTP/);
  assert.match(seed, /event_refresh: eventRefresh/);
});

test("administrative workflow progress retains its latest in-memory record if a D1 read misses", () => {
  assert.match(source, /let latest = initial;/);
  assert.match(source, /read<AdministrativeWorkflowRecord>\(createDiscoveryServiceClient\(this\.env\), key\) \?\? latest/);
  assert.match(source, /latest = next;/);
  assert.match(source, /latest = failed;/);
});

test("team season analytics recovery uses the published event roster and explicit TeamRuntime cache commands", () => {
  const start = source.indexOf("protected async rebuildTeamSeasonAnalytics(");
  const end = source.indexOf("protected async ingestSeason(", start);
  assert.ok(start >= 0 && end > start, "the durable recovery operation must exist");
  const operation = source.slice(start, end);
  assert.match(operation, /dispatch\(this\.env, "event", eventKey, "snapshot"/);
  assert.match(operation, /state\.teams/);
  assert.match(operation, /dispatch\(this\.env, "team", teamKey, "season-analytics-refresh"/);
  assert.match(operation, /rebuild-team-season-analytics-/);
  assert.match(operation, /completed_with_errors/);
  assert.doesNotMatch(operation, /acquireRuntimeBootstrap|participants/);
});

test("Jobs dispatches each operation to its dedicated Workflow binding", () => {
  assert.match(jobsSource, /TEAM_SEED_WORKFLOW/);
  assert.match(jobsSource, /EVENT_TEAM_SEED_WORKFLOW/);
  assert.match(jobsSource, /TEAM_SEASON_ANALYTICS_WORKFLOW/);
  assert.match(jobsSource, /SEASON_INGEST_WORKFLOW/);
  assert.doesNotMatch(jobsSource, /RUNTIME_ADMIN\s*:/);
  assert.doesNotMatch(jobsSource, /env\.RUNTIME_ADMIN\b/);
  for (const name of ["team-seed", "event-team-seed", "team-season-analytics", "season-ingest"]) {
    assert.match(wranglerSource, new RegExp('name = "' + name + '"'));
  }
  assert.doesNotMatch(wranglerSource, /name = "runtime-admin"/);
});
