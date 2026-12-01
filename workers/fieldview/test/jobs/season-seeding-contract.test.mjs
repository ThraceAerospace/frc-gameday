import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [discovery, readiness, acquisition, wrangler, polling, eventRuntime, teamRuntime] = await Promise.all([
  readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/season-readiness.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/runtime-bootstrap-acquisition.ts", import.meta.url), "utf8"),
  readFile(new URL("../../wrangler.toml", import.meta.url), "utf8"),
  readFile(new URL("../../src/jobs/polling-coordinator.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/runtime/event-runtime.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/runtime/team-runtime.ts", import.meta.url), "utf8"),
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

test("daily polling coordinator dispatches season baseline seeding", () => {
  assert.ok(polling.includes("EVENT_SEASON_READINESS"));
  assert.ok(polling.includes("dispatch-daily-event-baseline-seeding"));
  assert.ok(polling.includes("if (pollTeams && this.env.EVENT_SEASON_READINESS)"));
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
  assert.match(eventDiscovery, /canonical\.maxTeamPage/);
  assert.doesNotMatch(eventDiscovery, /canonical\.year\s*!==\s*season/);
  assert.match(eventDiscovery, /Canonical season status has an invalid TBA team-page bound/);

  const teamStart = discovery.indexOf('if (payload.operation === "discover-team-directory")');
  const teamEnd = discovery.indexOf('throw new Error("Unsupported season discovery operation:', teamStart);
  const teamDiscovery = discovery.slice(teamStart, teamEnd);
  assert.doesNotMatch(teamDiscovery, /canonical\.year\s*!==\s*season/);
  assert.match(teamDiscovery, /store\.catalog\("discover-team-page", \{ year: season, generation, page \}\)/);
  assert.match(teamDiscovery, /const expectedPages = Number\(canonical\.maxTeamPage\) \+ 1/);
});


test("baseline readiness markers are freshness-versioned and expired markers are rechecked", () => {
  assert.match(readiness, /includeValues: true/);
  assert.match(readiness, /marker\.readiness_version === 2/);
  assert.match(readiness, /marker\.refresh_required === false/);
  assert.match(readiness, /validUntil === null \|\| \(typeof validUntil === "number" && validUntil > Date\.now\(\)\)/);
  assert.match(readiness, /readinessResult\.state_valid === true && readinessResult\.refresh_required !== true/);
  assert.match(readiness, /verifiedBody\.state_valid === true && verifiedBody\.refresh_required !== true/);
  assert.match(readiness, /readiness_version: 2, valid_until: result\.valid_until/);
  assert.match(eventRuntime, /valid_until: validUntil/);
  assert.match(teamRuntime, /valid_until: validUntil/);
});
