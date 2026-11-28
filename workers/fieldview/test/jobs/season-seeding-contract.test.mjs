import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [discovery, readiness, acquisition, wrangler, polling] = await Promise.all([
  readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/season-readiness.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/runtime-bootstrap-acquisition.ts", import.meta.url), "utf8"),
  readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/polling-coordinator.ts", import.meta.url), "utf8"),
]);

test("season discovery dispatches baseline EventRuntime seeding after registering every event", () => {
  const registrationStart = discovery.indexOf('if (payload.operation === "register-event-batch")');
  const registrationEnd = discovery.indexOf('if (payload.operation === "discover-team-directory")', registrationStart);
  assert.ok(registrationStart >= 0 && registrationEnd > registrationStart);
  const registration = discovery.slice(registrationStart, registrationEnd);
  const register = registration.indexOf('namespace.get(namespace.idFromName(key))');
  const seed = registration.indexOf('step.do("dispatch-event-baseline-seed"');
  const teamDiscovery = registration.indexOf('child(jobId + "-team-directory", "discover-team-directory")');
  assert.ok(register >= 0 && seed > register,
    "the baseline seed must not race event Durable Object registration");
  assert.ok(teamDiscovery > seed,
    "the seed must be dispatched as part of the initial season-discovery path");
  assert.match(registration, /EVENT_SEASON_READINESS\.create/);
  assert.match(registration, /params: \{ year: season, requestedAt \}/);
  assert.match(registration, /event_baseline_seed_workflow_id/);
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
  assert.match(eventResources, /TBA_ENDPOINTS\.event\(eventKey\)/);
  assert.match(eventResources, /TBA_ENDPOINTS\.eventTeams\(eventKey\)/);
  assert.doesNotMatch(eventResources, /STATBOTICS|eventMatches|eventRankings/);
});

test("the season baseline seed is not gated by weekly projection membership", () => {
  const registrationStart = discovery.indexOf('if (payload.operation === "register-event-batch")');
  const registrationEnd = discovery.indexOf('if (payload.operation === "discover-team-directory")', registrationStart);
  const registration = discovery.slice(registrationStart, registrationEnd);
  assert.doesNotMatch(registration, /WEEKLY_EVENT_PROJECTION|events-this-week|weekStart|weekEnd/);
  assert.match(registration, /EVENT_SEASON_READINESS\.create/);
});


test("daily event baseline dispatcher fans out request-budgeted independent batches", () => {
  assert.ok(readiness.includes("eventKeys?: string[]"));
  assert.ok(readiness.includes("expectedRequestsPerEvent = 5"));
  assert.ok(readiness.includes("requestBudgetPerBatch = 100"));
  assert.ok(readiness.includes("Math.floor(requestBudgetPerBatch / expectedRequestsPerEvent)"));
  assert.ok(readiness.includes("eventKeys: chunk"));
  assert.ok(readiness.includes("EVENT_SEASON_READINESS.create"));
  assert.ok(!readiness.includes("wait-event-baseline-child-"));
  assert.ok(!readiness.includes('childStatus === "complete"'));
  assert.ok(readiness.includes("admin/event-baseline-complete/"));
  assert.ok(readiness.includes("entities_pending: pendingKeys.length"));
});

test("daily polling coordinator dispatches season baseline seeding", () => {
  assert.ok(polling.includes("EVENT_SEASON_READINESS"));
  assert.ok(polling.includes("dispatch-daily-event-baseline-seeding"));
  assert.ok(polling.includes("if (pollTeams && this.env.EVENT_SEASON_READINESS)"));
});

test("event baseline workflow permits bounded parallel batches", () => {
  const workflow = wrangler.match(/name = "event-season-readiness"[\\s\\S]*?concurrency = \\{ limit = (\\d+) \\}/);
  assert.ok(workflow, "event readiness workflow binding must declare concurrency");
  assert.ok(Number(workflow[1]) >= 4, "several bounded batches must run concurrently");
});
