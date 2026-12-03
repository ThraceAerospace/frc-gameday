import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [discovery, readiness, acquisition, wrangler, polling, queue, eventRuntime, teamRuntime] = await Promise.all([
  readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/season-readiness.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/runtime-bootstrap-acquisition.ts", import.meta.url), "utf8"),
  readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/polling-coordinator.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/season-ingest-queue.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/runtime/event-runtime.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/runtime/team-runtime.ts", import.meta.url), "utf8"),
]);

test("season ingestion waits for every event hydration batch before discovering teams", () => {
  const registrationStart = discovery.indexOf('if (payload.operation === "register-event-batch")');
  const registrationEnd = discovery.indexOf('if (payload.operation === "discover-team-directory")', registrationStart);
  assert.ok(registrationStart >= 0 && registrationEnd > registrationStart);
  const registration = discovery.slice(registrationStart, registrationEnd);
  const dispatch = registration.indexOf("dispatchAndWaitForSeasonIngestPhase");
  const teamDiscovery = registration.indexOf('child(jobId + "-team-directory", "discover-team-directory")');
  assert.ok(dispatch >= 0);
  assert.ok(teamDiscovery > dispatch, "team discovery must start after the event Queue phase resolves");
  assert.match(registration, /phase: "event"/);
  assert.match(registration, /workflowId: event\.instanceId/);
  assert.doesNotMatch(registration, /EVENT_SEASON_READINESS\.create/);
  assert.match(queue, /waitForEvent<SeasonIngestCompletion>/);
  assert.match(queue, /event_type: "season-ingest-" \+ input\.phase/);
});

test("baseline event seeding acquires only TBA Event and event-team roster resources", () => {
  const eventReadiness = readiness.slice(
    readiness.indexOf('export class EventSeasonReadinessWorkflow'),
    readiness.indexOf('export class TeamSeasonReadinessWorkflow'),
  );
  assert.match(eventReadiness, /runSeasonReadiness\(this\.env, event, step, "event"\)/);
  const eventResources = acquisition.slice(
    acquisition.indexOf("function eventResources"),
    acquisition.indexOf("function teamResources"),
  );
  assert.match(eventResources, /TBAApiClient\.eventPath\(eventKey\)/);
  assert.match(eventResources, /tba\.getEvent\(eventKey\)/);
  assert.match(eventResources, /TBAApiClient\.eventTeamsPath\(eventKey\)/);
  assert.match(eventResources, /tba\.getEventTeams\(eventKey\)/);
  assert.doesNotMatch(eventResources, /STATBOTICS|eventMatches|eventRankings/);
});

test("season ingestion resource hydration is not gated by weekly projection membership", () => {
  const registrationStart = discovery.indexOf('if (payload.operation === "register-event-batch")');
  const registrationEnd = discovery.indexOf('if (payload.operation === "discover-team-directory")', registrationStart);
  const registration = discovery.slice(registrationStart, registrationEnd);
  assert.doesNotMatch(registration, /WEEKLY_EVENT_PROJECTION|events-this-week|weekStart|weekEnd/);
  assert.match(registration, /dispatchAndWaitForSeasonIngestPhase/);
});

test("season ingestion covers every runtime-owned resource endpoint", () => {
  const eventStart = eventRuntime.indexOf("export function eventResourceEndpoints");
  const eventEnd = eventRuntime.indexOf("/**", eventStart);
  const eventInventory = eventRuntime.slice(eventStart, eventEnd);
  assert.equal((eventInventory.match(/TBAApiClient\.\w+Path\(/g) ?? []).length, 12);
  assert.match(queue, /eventResourceEndpoints\(key\)/);
  assert.match(queue, /StatboticsApiClient\.matchesPath/);
  const teamStart = teamRuntime.indexOf("export function teamResourceEndpoints");
  const teamEnd = teamRuntime.indexOf("function maxAge", teamStart);
  const teamInventory = teamRuntime.slice(teamStart, teamEnd);
  assert.equal((teamInventory.match(/\{ provider:/g) ?? []).length, 7);
  assert.match(queue, /teamResourceEndpoints\(key, message\.year\)/);
  assert.doesNotMatch(queue, /publish-state|normalizeFieldViewEventState|normalizeFieldViewTeamState/);
});
test("season ingestion uses one bounded Queue with dead-letter reporting", () => {
  assert.match(wrangler, /binding = "SEASON_INGEST_QUEUE"/);
  assert.match(wrangler, /queue = "fieldview-season-ingest"/);
  assert.match(wrangler, /max_batch_size = 1/);
  assert.match(wrangler, /max_concurrency = 1/);
  assert.match(wrangler, /dead_letter_queue = "fieldview-season-ingest-dlq"/);
  assert.match(wrangler, /queue = "fieldview-season-ingest-dlq"/);
  assert.match(queue, /EVENT_KEYS_PER_MESSAGE = 6/);
  assert.match(queue, /TEAM_KEYS_PER_MESSAGE = 10/);
  assert.match(queue, /MAX_DELIVERIES = 6/);
  assert.match(queue, /consumeSeasonIngestDeadLetters/);
  assert.doesNotMatch(queue, /publish-state|normalizeFieldViewEventState|normalizeFieldViewTeamState|season-analytics/);
});

test("manual and automated season ingestion both start SeasonDiscoveryWorkflow", () => {
  assert.match(discovery, /if \(operation === "season-ingest"\) \{\s*await env\.SEASON_DISCOVERY\.create\(\{\s*id: workflowId,\s*params: \{ operation: "discover-season", year, requestedAt, jobId: workflowId \}/);
  assert.match(discovery, /: env\.SEASON_DISCOVERY;/);
  assert.match(polling, /this\.env\.SEASON_DISCOVERY!\.create/);
  assert.match(polling, /operation: "discover-season"/);
  assert.doesNotMatch(polling, /EVENT_SEASON_READINESS!\.create/);
  assert.doesNotMatch(wrangler, /name = "season-ingest"/);
  assert.doesNotMatch(discovery, /SEASON_INGEST_WORKFLOW/);
});

test("daily event baseline dispatcher fans out request-budgeted independent batches", () => {
  assert.ok(readiness.includes("eventKeys?: string[]"));
  assert.ok(readiness.includes('kind === "event" ? 5 : 6'));
  assert.ok(readiness.includes("requestBudgetPerBatch = 100"));
  assert.ok(readiness.includes("Math.floor(requestBudgetPerBatch / expectedRequestsPerEntity)"));
  assert.ok(readiness.includes('kind === "event" ? { eventKeys: chunk } : { teamKeys: chunk }'));
  assert.ok(readiness.includes("env.EVENT_SEASON_READINESS : env.TEAM_SEASON_READINESS"));
  assert.ok(!readiness.includes("wait-event-baseline-child-"));
  assert.ok(!readiness.includes('childStatus === "complete"'));
  assert.ok(readiness.includes('"admin/" + kind + "-baseline-complete/"'));
  assert.ok(readiness.includes("entities_pending: pendingKeys.length"));
});

test("team baseline seeding fans out request-budgeted independent batches", () => {
  assert.ok(readiness.includes("teamKeys?: string[]"));
  assert.ok(readiness.includes("Team baseline child contains invalid or undiscovered team keys"));
  assert.ok(readiness.includes('kind === "event" ? 5 : 6'));
  assert.ok(readiness.includes("requestBudgetPerBatch = 100"));
  assert.ok(readiness.includes("teamKeys: chunk"));
  assert.ok(readiness.includes("TEAM_SEASON_READINESS"));
  assert.ok(readiness.includes('"admin/" + kind + "-baseline-complete/"'));
  assert.ok(readiness.includes("entities_pending: pendingKeys.length"));
  assert.ok(readiness.includes(': !Array.isArray(event.payload?.teamKeys)'));
  assert.ok(!readiness.includes("wait-team-baseline-child-"));
});

test("daily polling coordinator starts the unified season-ingestion Workflow", () => {
  const dispatch = polling.indexOf('step.do("dispatch-daily-unified-season-ingest"');
  const projection = polling.indexOf('const discovery = await step.do("load-current-season-and-week-projection"');
  const noEvents = polling.indexOf("if (allThisWeekEvents.length === 0)");
  assert.ok(dispatch >= 0 && projection > dispatch && noEvents > projection);
  assert.match(polling, /this\.env\.SEASON_DISCOVERY!\.create/);
  assert.match(polling, /operation: "discover-season"/);
  assert.doesNotMatch(polling, /EVENT_SEASON_READINESS!\.create/);
  assert.match(polling, /routine_polling_skipped: true/);
});

test("event and team baseline workflows permit bounded parallel batches", () => {
  assert.ok(wrangler.includes('name = "event-season-readiness"'));
  assert.ok(wrangler.includes('name = "team-season-readiness"'));
  assert.equal((wrangler.match(/concurrency = \{ limit = 4 \}/g) ?? []).length >= 2, true,
    "event and team batches must run with bounded concurrency");
});


test("season readiness checks only the requested runtime registration markers", () => {
  const helperStart = readiness.indexOf("async function ensureRegistered(");
  const helperEnd = readiness.indexOf("\nasync function runSeasonReadiness(", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = readiness.slice(helperStart, helperEnd);

  assert.match(helper, /Promise\.all\(keys\.map\(async \(key\)/);
  assert.match(helper, /store\.get\(prefix \+ key \+ "\.json"\)/);
  assert.doesNotMatch(helper, /\.list\(/);
  assert.match(helper, /return \[\.\.\.registered\]/);

  const runStart = readiness.indexOf("async function runSeasonReadiness(");
  const runEnd = readiness.indexOf("export class EventSeasonReadinessWorkflow", runStart);
  const run = readiness.slice(runStart, runEnd);
  assert.match(run, /const registeredKeys = await ensureRegistered\(env, kind, keys, year, step\)/);
  assert.doesNotMatch(run, /registeredKeys\(env, kind\)/);
  assert.doesNotMatch(run, /const registry = await/);
});


test("historical season discovery is independent of the canonical season year", () => {
  const start = discovery.indexOf('if (payload.operation === "discover-season")');
  const end = discovery.indexOf('if (payload.operation === "register-event-batch")', start);
  const eventDiscovery = discovery.slice(start, end);
  assert.match(eventDiscovery, /readTbaMaxTeamPage\(this\.env\)/);
  assert.match(eventDiscovery, /max_team_page/);
  assert.doesNotMatch(eventDiscovery, /canonical\.year\s*!==\s*season/);
  assert.doesNotMatch(eventDiscovery, /discovery\\/current-season\\.json/);

  const teamStart = discovery.indexOf('if (payload.operation === "discover-team-directory")');
  const teamEnd = discovery.indexOf('throw new Error("Unsupported season discovery operation:', teamStart);
  const teamDiscovery = discovery.slice(teamStart, teamEnd);
  assert.doesNotMatch(teamDiscovery, /canonical\.year\s*!==\s*season/);
  assert.match(teamDiscovery, /store\.catalog\("discover-team-page", \{ year: season, generation, page \}\)/);
  assert.match(teamDiscovery, /const expectedPages = Number\(maxTeamPage\) \+ 1/);
});
