import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../../src/jobs/season-readiness.ts", import.meta.url), "utf8");
const jobsSource = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");
const workerEntry = await readFile(new URL("../../src/index.ts", import.meta.url), "utf8");
const wrangler = await readFile(new URL("../../wrangler.toml", import.meta.url), "utf8");
const readinessDispatchStart = jobsSource.indexOf('url.pathname === "/internal/admin/event-season-readiness"');
const resolverDispatchStart = jobsSource.indexOf('url.pathname === "/internal/admin/season-status-resolver"', readinessDispatchStart);
const readinessDispatch = jobsSource.slice(readinessDispatchStart, resolverDispatchStart);

const eventStart = source.indexOf("export class EventSeasonReadinessWorkflow");
const teamStart = source.indexOf("export class TeamSeasonReadinessWorkflow");
const resolverStart = source.indexOf("export class SeasonStatusResolverWorkflow");

assert.ok(eventStart >= 0 && teamStart > eventStart && resolverStart > teamStart,
  "event readiness, team readiness, and season resolution must remain separate Workflow classes");

const eventWorkflow = source.slice(eventStart, teamStart);
const teamWorkflow = source.slice(teamStart, resolverStart);
const readinessRunner = source.slice(source.indexOf("async function runSeasonReadiness"), eventStart);

test("event and team readiness use distinct entity-scoped Workflow entrypoints", () => {
  assert.match(eventWorkflow, /runSeasonReadiness\(this\.env, event, step, "event"\)/);
  assert.match(teamWorkflow, /runSeasonReadiness\(this\.env, event, step, "team"\)/);
});

test("readiness inspects provider resources and bootstraps only missing entity data", () => {
  assert.match(readinessRunner, /dispatchRuntime\(env, kind, key, "readiness"/);
  assert.match(readinessRunner, /dispatchRuntime\(env, kind, key, "bootstrap"/);
  assert.match(readinessRunner, /already_initialized/);
  assert.match(readinessRunner, /resource_status/);
  assert.doesNotMatch(readinessRunner, /SEASON_REFRESH_QUEUE|sendBatch|consumeSeasonRefreshQueue/);
});

test("readiness executions persist indexed run records and chunked resource results", () => {
  assert.match(readinessRunner, /admin\/workflow-runs\/index/);
  assert.match(readinessRunner, /result_chunks/);
  assert.match(readinessRunner, /results\//);
  assert.match(readinessRunner, /summary\.json/);
  assert.match(readinessRunner, /completed_with_errors/);
  assert.match(readinessRunner, /for \(const key of registered\)/,
    "each entity bootstrap must run in its own Workflow step to stay below the per-invocation subrequest limit");
  assert.match(readinessRunner, /progress\/" \+ key \+ "\.json/,
    "each completed entity result must be persisted immediately");
  assert.doesNotMatch(readinessRunner, /mapWithConcurrency/,
    "multiple provider acquisitions must not share one Worker invocation");
});

test("readiness dispatch persists a queued run before returning its workflow ID", () => {
  const recordWrite = readinessDispatch.indexOf('store.put(runPrefix + "/record.json"');
  const indexWrite = readinessDispatch.indexOf('store.put(indexKey');
  const createWorkflow = readinessDispatch.indexOf("await workflow.create");
  assert.ok(recordWrite >= 0 && indexWrite > recordWrite && createWorkflow > indexWrite,
    "the run record and index must exist before the Workflow can be polled");
  assert.match(readinessDispatch, /status: "queued"/);
  assert.match(readinessDispatch, /status: "failed"/);
});


test("TBA status is copied directly into individual KV season keys without D1 persistence", () => {
  const resolver = source.slice(resolverStart);
  assert.match(resolver, /new TBAApiClient/);
  assert.match(resolver, /api\.getStatus\(\)/);
  assert.match(resolver, /put\("current_season", status\.currentSeason\)/);
  assert.match(resolver, /put\("max_season", status\.maxSeason\)/);
  assert.match(resolver, /put\("tba_status", JSON\.stringify\(status\.raw\)\)/);
  assert.match(resolver, /put\("tba_status_checked_at", String\(status\.checkedAt\)\)/);
  assert.match(resolver, /padStart\(4, "0"\)/);
  assert.match(resolver, /parseYear\(body\.current_season, "current_season"\)/);
  assert.match(resolver, /parseYear\(body\.max_season, "max_season"\)/);
  assert.doesNotMatch(resolver, /createDiscoveryServiceClient|resolve-current-season|system\/canonical-season/);
});

test("season discovery reads the TBA team-page bound from the raw KV status snapshot", () => {
  assert.match(jobsSource, /async function readTbaMaxTeamPage/);
  assert.match(jobsSource, /get\("tba_status"\)/);
  assert.match(jobsSource, /status\.max_team_page/);
  assert.doesNotMatch(jobsSource, /system\/canonical-season\.json|discovery\/current-season\.json/);
});

test("daily Worker cron schedules the TBA status resolver", () => {
  assert.ok(wrangler.includes('"17 4 * * *"'));
  assert.ok(workerEntry.includes('controller.cron === "17 4 * * *"'));
  assert.ok(workerEntry.includes("env.SEASON_STATUS_RESOLVER.create"));
});
