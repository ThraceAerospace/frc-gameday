import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/jobs/runtime-admin.ts", import.meta.url), "utf8");

test("RuntimeAdminWorkflow can recover its initial record from its immutable Workflow payload", () => {
  const start = source.indexOf('step.do("ensure-runtime-admin-job"');
  const end = source.indexOf("let latest = initial;", start);
  assert.ok(start >= 0 && end > start, "startup must ensure the job record before dispatching work");
  const ensure = source.slice(start, end);
  assert.match(ensure, /read<RuntimeAdminRecord>\(store, key\)/);
  assert.match(ensure, /stored\.workflow_id !== p\.workflowId/);
  assert.match(ensure, /stored\.operation !== p\.operation/);
  assert.match(ensure, /stored\.year !== p\.year/);
  assert.match(ensure, /const recovered = initialRecord\(p\)/);
  assert.match(ensure, /await write\(store, key, recovered\)/);
  assert.doesNotMatch(ensure, /Runtime admin job record is missing/);
});

test("event-team seeding bootstraps EventRuntime before it fans out participant teams", () => {
  assert.match(source, /acquireRuntimeBootstrap\(this\.env, "event", eventKey, p\.year/);
  const seedStart = source.indexOf("private async seedEventTeams(");
  const seedEnd = source.indexOf("private async ingestSeason(", seedStart);
  const seed = source.slice(seedStart, seedEnd);
  const bootstrap = seed.indexOf('step.do("bootstrap-event-runtime-baseline"');
  const refresh = seed.indexOf('step.do("refresh-event-runtime-resources"');
  const participants = seed.indexOf('step.do("event-participants-"');
  const teamFanout = seed.indexOf('step.do("dispatch-event-team-batch-"');
  assert.ok(bootstrap >= 0 && refresh > bootstrap && participants > refresh && teamFanout > participants);
  assert.match(seed, /EventRuntime bootstrap returned HTTP/);
  assert.match(seed, /event_refresh: eventRefresh/);
});

test("RuntimeAdminWorkflow retains its latest in-memory record if a D1 read misses", () => {
  assert.match(source, /let latest = initial;/);
  assert.match(source, /read<RuntimeAdminRecord>\(createDiscoveryServiceClient\(this\.env\), key\) \?\? latest/);
  assert.match(source, /latest = next;/);
  assert.match(source, /latest = failed;/);
});

test("team season analytics recovery uses the published event roster and explicit TeamRuntime cache commands", () => {
  const start = source.indexOf("private async rebuildTeamSeasonAnalytics(");
  const end = source.indexOf("private async ingestSeason(", start);
  assert.ok(start >= 0 && end > start, "the durable recovery operation must exist");
  const operation = source.slice(start, end);
  assert.match(operation, /dispatch\(this\.env, "event", eventKey, "snapshot"/);
  assert.match(operation, /state\.teams/);
  assert.match(operation, /dispatch\(this\.env, "team", teamKey, "season-analytics-refresh"/);
  assert.match(operation, /rebuild-team-season-analytics-/);
  assert.match(operation, /completed_with_errors/);
  assert.doesNotMatch(operation, /acquireRuntimeBootstrap|participants/);
});
