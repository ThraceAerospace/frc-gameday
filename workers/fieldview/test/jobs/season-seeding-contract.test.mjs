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

test("season ingestion hydrates every EventRuntime and TeamRuntime resource endpoint", () => {
  const eventInventory = eventRuntime.slice(
    eventRuntime.indexOf("export function eventResourceEndpoints"),
    eventRuntime.indexOf("/**", eventRuntime.indexOf("export function eventResourceEndpoints")),
  );
  assert.equal((eventInventory.match(/TBA_ENDPOINTS\./g) ?? []).length, 12);
  assert.match(queue, /eventResourceEndpoints\(key\)/);
  assert.match(queue, /STATBOTICS_ENDPOINTS\.matches/);
  const teamInventory = teamRuntime.slice(
    teamRuntime.indexOf("export function teamResourceEndpoints"),
    teamRuntime.indexOf("function maxAge", teamRuntime.indexOf("export function teamResourceEndpoints")),
  );
  assert.equal((teamInventory.match(/\{ provider:/g) ?? []).length, 7);
  assert.match(queue, /teamResourceEndpoints\(key, message\.year\)/);
  assert.match(queue, /dispatchRuntime\(env, message\.phase, key, "refresh", \{ endpoints \}/);
});

test("unavailable provider resources are retained as non-fatal hydration outcomes", () => {
  assert.match(queue, /item\.status !== "unavailable"/);
  assert.match(queue, /unavailable_resources:/);
  assert.match(queue, /failed_keys: failedKeys/);
  assert.match(queue, /message\.retry\(\{ delaySeconds: 60 \}\)/);
});

test("manual and automated season ingestion use the same SeasonDiscoveryWorkflow", () => {
  assert.match(discovery, /params: operation === "season-ingest"\s*\? \{ operation: "discover-season", year, requestedAt, jobId: workflowId \}/);
  assert.match(polling, /this\.env\.SEASON_DISCOVERY!\.create/);
  assert.match(polling, /operation: "discover-season"/);
  assert.doesNotMatch(polling, /EVENT_SEASON_READINESS!\.create/);
  assert.match(wrangler, /name = "season-discovery"[\s\S]*binding = "SEASON_DISCOVERY"/);
  assert.doesNotMatch(wrangler, /name = "season-ingest"/);
  assert.doesNotMatch(wrangler, /SEASON_INGEST_WORKFLOW/);
});

test("season ingestion uses one dedicated bounded Queue consumer", () => {
  assert.match(wrangler, /binding = "SEASON_INGEST_QUEUE"/);
  assert.match(wrangler, /queue = "fieldview-season-ingest"/);
  assert.match(wrangler, /max_batch_size = 1/);
  assert.match(wrangler, /max_concurrency = 1/);
  assert.match(wrangler, /dead_letter_queue = "fieldview-season-ingest-dlq"/);
  assert.match(wrangler, /queue = "fieldview-season-ingest-dlq"/);
  assert.match(queue, /consumeSeasonIngestDeadLetters/);
  assert.match(queue, /EVENT_KEYS_PER_MESSAGE = 6/);
  assert.match(queue, /TEAM_KEYS_PER_MESSAGE = 10/);
  assert.match(queue, /MAX_DELIVERIES = 6/);
  assert.doesNotMatch(queue, /publish-state|normalizeFieldViewEventState|normalizeFieldViewTeamState|season-analytics/);
});

test("baseline readiness operations remain independent of season ingestion", () => {
  assert.match(readiness, /runSeasonReadiness\(this\.env, event, step, "event"\)/);
  assert.match(readiness, /runSeasonReadiness\(this\.env, event, step, "team"\)/);
  assert.match(readiness, /requestBudgetPerBatch = 100/);
  assert.match(readiness, /"admin\/" \+ kind \+ "-baseline-complete\/" \+ year/);
});

test("baseline event seeding acquisition remains a separate minimal operation", () => {
  const eventResources = acquisition.slice(
    acquisition.indexOf("function eventResources"),
    acquisition.indexOf("function teamResources"),
  );
  assert.match(eventResources, /TBA_ENDPOINTS\.event\(eventKey\)/);
  assert.match(eventResources, /TBA_ENDPOINTS\.eventTeams\(eventKey\)/);
  assert.doesNotMatch(eventResources, /STATBOTICS|eventMatches|eventRankings/);
});

test("daily polling starts unified season ingestion even when the current week has no events", () => {
  const dispatch = polling.indexOf('step.do("dispatch-daily-unified-season-ingest"');
  const noEvents = polling.indexOf("if (allThisWeekEvents.length === 0)");
  assert.ok(dispatch >= 0 && noEvents > dispatch,
    "daily season ingestion must be considered before the no-current-week-events early return");
  assert.match(polling, /status: "already_completed"/);
  assert.match(polling, /status: "already_running"/);
  assert.match(polling, /routine_polling_skipped: true/);
});

test("event and team baseline readiness workflows retain bounded parallel batches", () => {
  assert.ok(wrangler.includes('name = "event-season-readiness"'));
  assert.ok(wrangler.includes('name = "team-season-readiness"'));
  assert.equal((wrangler.match(/concurrency = \{ limit = 4 \}/g) ?? []).length >= 2, true);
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
});

test("historical season discovery remains independent of the canonical season year", () => {
  const start = discovery.indexOf('if (payload.operation === "discover-season")');
  const end = discovery.indexOf('if (payload.operation === "register-event-batch")', start);
  const eventDiscovery = discovery.slice(start, end);
  assert.match(eventDiscovery, /canonical\.maxTeamPage/);
  assert.doesNotMatch(eventDiscovery, /canonical\.year\s*!==\s*season/);
  assert.match(eventDiscovery, /Canonical season status has an invalid TBA team-page bound/);
  const teamStart = discovery.indexOf('if (payload.operation === "discover-team-directory")');
  const teamEnd = discovery.indexOf('throw new Error("Unsupported season discovery operation:', teamStart);
  const teamDiscovery = discovery.slice(teamStart, teamEnd);
  assert.doesNotMatch(teamDiscovery, /canonical\.year\s*!==\s*season/);
  assert.match(teamDiscovery, /store\.catalog\("discover-team-page", \{ year: season, generation, page \}\)/);
});
