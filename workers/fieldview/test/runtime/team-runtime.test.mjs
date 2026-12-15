import assert from "node:assert/strict";
import test from "node:test";
import { TeamRuntime, teamResourceEndpoints } from "../../src/runtime/team-runtime.ts";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";
import { FRC_COLORS_ENDPOINTS } from "../../../../packages/providers/frc-colors/src/endpoints.ts";

class MemoryStorage {
  values = new Map(); alarmAt = null;
  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, value); }
  async list({ prefix = "" } = {}) { return new Map([...this.values].filter(([key]) => key.startsWith(prefix))); }
  async delete(key) { return this.values.delete(key); }

  transactionTail = Promise.resolve();
  async transaction(callback) {
    const previous = this.transactionTail;
    let release;
    this.transactionTail = new Promise((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); }
    finally { release(); }
  }
}
const env = (fetcher) => ({ TBA_API_KEY: "test-key", TBA_API_BASE_URL: "https://www.thebluealliance.com/api/v3", STATBOTICS_API_BASE_URL: "https://api-statbotics.popcornpenguins.com", FRC_COLORS_API_BASE_URL: "https://api.frc-colors.com/v1", RUNTIME_ADMIN_TOKEN: "admin", TBA_WEBHOOK_SECRET: "unused", EVENT_RUNTIME: { idFromName: (key) => key, get: () => ({ fetch: async () => new Response() }) }, DISCOVERY_STORAGE: { async get(key) { return key === "discovery/current-season.json" ? JSON.stringify({ year: 2026, checkedAt: Date.now() }) : undefined; }, async put() {}, async list() { return new Map(); }, async delete() { return false; } }, fetcher });

test("TeamRuntime does not register a Durable Object alarm handler", () => {
  assert.equal(TeamRuntime.prototype.alarm, undefined);
});

test("TeamRuntime exposes only pending event analytics to the central recovery coordinator", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461";
  storage.values.set("team-key", teamKey);
  const pendingState = { event_key: "2026pending", team_key: teamKey, sources: {}, analytics: { metrics: [] } };
  storage.values.set("team-event-state:2026pending", pendingState);
  storage.values.set("team-event-state:2026pending:inputs", {
    event_source_revision: 8, team_source_revision: 3, comparison_input_updated_at: 1234,
    calculated_at: 5678, publication_status: "pending",
  });
  storage.values.set("team-event-revision:2026pending", 6);
  storage.values.set("team-event-state:2026published", {
    event_key: "2026published", team_key: teamKey, sources: {}, analytics: { metrics: [] },
  });
  storage.values.set("team-event-state:2026published:inputs", {
    event_source_revision: 4, team_source_revision: 3, comparison_input_updated_at: 1000,
    publication_status: "published",
  });
  storage.values.set("team-event-state:2025pending", {
    event_key: "2025pending", team_key: teamKey, sources: {}, analytics: { metrics: [] },
  });
  storage.values.set("team-event-state:2025pending:inputs", {
    event_source_revision: 2, team_source_revision: 1, comparison_input_updated_at: 900,
    publication_status: "pending",
  });
  let providerCalls = 0;
  const runtime = new TeamRuntime({ storage }, {
    ...env(async () => {
      providerCalls += 1;
      throw new Error("pending analytics inspection must not fetch providers");
    }),
    DISCOVERY_STORAGE: {
      async get() { throw new Error("pending analytics inspection must not read DiscoveryService"); },
      async put() {}, async list() { return new Map(); }, async delete() { return false; },
    },
  }, teamKey);
  const response = await runtime.fetch(new Request("https://team-runtime/pending-event-analytics?year=2026", {
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    team_key: teamKey,
    year: 2026,
    pending: [{
      event_key: "2026pending",
      team_event_revision: 6,
      event_source_revision: 8,
      team_source_revision: 3,
      comparison_input_updated_at: 1234,
      calculated_at: 5678,
    }],
  });
  assert.equal(providerCalls, 0);
  const unauthorized = await runtime.fetch(new Request("https://team-runtime/pending-event-analytics?year=2026", {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(unauthorized.status, 401);
});
test("TeamRuntime reconstructs a failed-source projection from retained endpoint data", async () => {
  const storage = new MemoryStorage();
  const teamKey = "frc3461", year = 2026;
  const resources = teamResourceEndpoints(teamKey, year);
  const lastFetchedAt = Date.now() - 60_000;
  const failedState = {
    endpoint: resources[0].endpoint, status: "failed", data: { key: teamKey, team_number: 3461 },
    providerData: { key: teamKey, team_number: 3461 }, etag: '"last-good"',
    lastFetchedAt, expiresAt: Date.now() - 1, revision: 3,
    validatorRevision: 3, lastAttemptAt: Date.now(), lastWebhookAt: null,
    lastError: "provider unavailable",
  };
  storage.values.set("endpoint:" + resources[0].endpoint, failedState);
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("snapshot must not retry provider I/O");
  }), teamKey);

  const response = await runtime.snapshot(year);
  assert.equal(response.status, 200);
  const projection = await response.json();
  assert.equal(projection.team.team_number, 3461,
    "the last-good provider representation remains available");
  assert.equal(projection.sources.tba_team.status, "failed",
    "the ephemeral projection reflects the current failed source status");
  assert.equal(storage.values.has("team-state:" + year + ":publication"), false,
    "read-time TeamState is never persisted");
});

test("TeamRuntime ignores precomputed TeamState keys and derives from provider endpoint records", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461", year = 2026;
  storage.values.set("team-key", teamKey);
  storage.values.set("team-state:" + year, {
    team_key: teamKey, year, team: { key: teamKey, team_number: 9999 }, sources: {},
  });
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("a read must not acquire missing provider data");
  }), teamKey);
  const response = await runtime.fetch(new Request("https://team-runtime/snapshot?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert.equal(snapshot.team_key, teamKey);
  assert.equal(snapshot.team, undefined, "a precomputed state key is not a source of truth");
  assert.equal(storage.values.has("team-state:" + year), true, "reads do not migrate or rewrite unrelated old keys");
});

test("TeamRuntime derives snapshots on read without persisting them", async () => {
  const storage = new MemoryStorage(), calls = [], teamKey = "frc3461", year = 2026;
  let activeRequests = 0, maxConcurrentRequests = 0;
  let writes = 0;
  const originalPut = storage.put.bind(storage);
  storage.put = async (key, value) => { writes += 1; return originalPut(key, value); };
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    calls.push(String(url));
    activeRequests += 1;
    maxConcurrentRequests = Math.max(maxConcurrentRequests, activeRequests);
    await new Promise((resolve) => setTimeout(resolve, 1));
    activeRequests -= 1;
    if (String(url).endsWith("/team/frc3461")) return Response.json({ key: teamKey, team_number: 3461 }, { headers: { ETag: '"team-v1"' } });
    return Response.json([]);
  }), teamKey);
  const read = () => runtime.fetch(new Request("https://team/snapshot?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  const first = await read();
  assert.equal(first.status, 200, "an empty TeamRuntime returns an incomplete normalized TeamState");
  const emptyState = await first.json();
  assert.equal(emptyState.team_key, teamKey);
  assert.equal(emptyState.year, year);
  assert.deepEqual(emptyState.sources, {});
  assert.equal(writes, 0, "a missing hot cache must not write TeamState");
  const eventState = await runtime.fetch(new Request("https://team/event-state?event_key=2026demand&year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(eventState.status, 404, "an existing TeamRuntime without TeamEventState returns not found");
  assert.equal(calls.length, 0, "public reads never initiate provider acquisition");
  assert.equal(storage.alarmAt, null, "public reads do not arm background work");
  assert.equal((storage.values.get("manual:poll-queue") ?? []).length, 0);

  const readiness = await runtime.fetch(new Request("https://team/readiness?year=" + year, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(readiness.status, 200);
  const result = await readiness.json();
  assert.equal(result.state_valid, false);
  assert.equal(result.refresh_required, true);
  assert.equal(result.refresh_dispatched, false);
  assert.equal(calls.length, 0, "readiness inspects coverage without provider I/O");
  assert.equal((storage.values.get("manual:poll-queue") ?? []).length, 0);

  assert.equal((await read()).status, 200, "an empty projection remains readable");
  assert.equal(writes, 0, "readiness and repeated snapshot reads must not write");
  const refresh = await runtime.fetch(new Request("https://team/refresh?year=" + year, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(refresh.status, 200);
  assert.equal(calls.length, 7, "the explicit refresh command fetches each required resource inside TeamRuntime");
  assert.equal((storage.values.get("manual:poll-queue") ?? []).length, 0);
  assert.equal(storage.alarmAt, null);
  assert.equal(maxConcurrentRequests, 1, "one TeamRuntime alarm must never run provider requests concurrently");
  const writesAfterRefresh = writes;
  assert.ok(writesAfterRefresh > 0, "explicit provider refresh persists endpoint resources");
  const second = await read();
  assert.equal(second.status, 200);
  assert.equal(writes, writesAfterRefresh, "snapshot reads after refresh must not add row writes");
  const snapshot = await second.json();
  assert.equal(snapshot.team.team_number, 3461);
  assert.equal(snapshot.sources.tba_team.status, "available");
  assert.equal(snapshot.sources.tba_team.validator, '"team-v1"');
  assert.equal(snapshot.team.sources.tba_team.status, "available");
  assert.equal("tba_team_media" in snapshot.team.sources, false);
  assert.equal(snapshot.media.length, 0);
  const evictedRuntime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("cache eviction must not trigger provider acquisition");
  }), teamKey);
  const afterEviction = await evictedRuntime.fetch(new Request("https://team/snapshot?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(afterEviction.status, 200);
  assert.equal((await afterEviction.json()).team.team_number, 3461);
  assert.equal(writes, writesAfterRefresh, "rebuilding TeamState after DO eviction must not write");
});

test("TeamRuntime seed performs its own provider refresh before returning", async () => {
  const storage = new MemoryStorage();
  const calls = [];
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    calls.push(String(url));
    return Response.json([]);
  }), "frc3461");
  const response = await runtime.fetch(new Request("https://team/seed?year=2026", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.attempted, true);
  assert.equal(calls.length, 7, "TeamRuntime seed fetches its own provider resources inline");
  assert.equal(storage.alarmAt, null);
  assert.equal((storage.values.get("manual:poll-queue") ?? []).length, 0);
});


test("TeamRuntime retains last-good data and marks a failed refresh stale", async () => {
  const storage = new MemoryStorage(); let fail = false;
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    if (fail) return new Response("offline", { status: 503 });
    if (String(url).endsWith("/team/frc3461")) return Response.json({ key: "frc3461", team_number: 3461 });
    return Response.json([]);
  }), "frc3461");
  const ingestProfile = () => new Request("https://team/ingest-resource?year=2026", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461", "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: "/team/frc3461" }),
  });
  const firstRefresh = await runtime.fetch(ingestProfile());
  assert.equal(firstRefresh.status, 200);
  fail = true;
  const refresh = await runtime.fetch(ingestProfile());
  assert.equal(refresh.status, 200);
  const snapshotResponse = await runtime.fetch(new Request("https://team/snapshot?year=2026", {
    headers: { "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal(snapshotResponse.headers.get("X-FieldView-Publication-Status"), "stale");
  const snapshot = await snapshotResponse.json();
  assert.equal(snapshot.team.team_number, 3461);
});


test("TeamRuntime admin seed directly refreshes resources sequentially", async () => {
  const storage = new MemoryStorage(), calls = [];
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/team/frc3461")) return Response.json({ key: "frc3461", team_number: 3461 });
    return Response.json([]);
  }), "frc3461");
  const response = await runtime.fetch(new Request("https://team/seed?year=2026", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.attempted, true);
  assert.equal(calls.length, 7, "seed requests fetch providers directly inside the runtime");
  assert.equal((storage.values.get("manual:poll-queue") ?? []).length, 0);
  const snapshot = await runtime.fetch(new Request("https://team/snapshot?year=2026", {
    headers: { "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal((await snapshot.json()).team.team_number, 3461);
  assert.equal(calls.length, 7);
  assert.ok(calls.some((url) => url.includes("frc3461")));
  assert.match(calls[0], /\/team\/frc3461\/events\/2026$/);
});

test("TeamRuntime rejects identity mismatch and protects admin state", async () => {
  const runtime = new TeamRuntime({ storage: new MemoryStorage() }, env(async () => new Response()), "frc3461");
  const mismatch = await runtime.fetch(new Request("https://team/snapshot", { headers: { "X-FieldView-Team-Key": "frc254" } }));
  assert.equal(mismatch.status, 400);
  const state = await runtime.fetch(new Request("https://team/state", { headers: { "X-FieldView-Team-Key": "frc3461" } }));
  assert.equal(state.status, 401);
});






test("TeamRuntime dispatches each team resource through its declared provider", async () => {
  const storage = new MemoryStorage(), calls = [];
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    calls.push(String(url));
    return Response.json([]);
  }), "2485");
  const headers = { "X-FieldView-Team-Key": "2485", Authorization: "Bearer admin" };
  const refresh = await runtime.fetch(new Request("https://team/refresh?year=2026", { method: "POST", headers }));
  assert.equal(refresh.status, 200);
  assert.equal(calls.length, 7, "TBA changes trigger one-shot Statbotics enrichment within the same direct refresh");

  const state = await runtime.fetch(new Request("https://team/state", { headers }));
  const diagnostics = await state.json();
  assert.equal(diagnostics.polling.length, 0, "TeamRuntime owns no polling tasks");
  assert.equal(diagnostics.readiness.polling_owner, "PollingCoordinatorWorkflow");
  assert.equal(diagnostics.readiness.local_poll_tasks, 0);

  assert.ok(calls.some((url) => url.includes("thebluealliance.com") && url.endsWith("/team/frc2485")));
  assert.ok(calls.some((url) => url.includes("statbotics") && url.includes("/team_year/2485/2026")));
  assert.ok(calls.some((url) => url.includes("frc-colors") && url.endsWith("/team/2485")));
});

test("TeamRuntime records active events for the coordinator without creating polling tasks", async () => {
  const storage = new MemoryStorage();
  const runtime = new TeamRuntime({ storage }, env(async () => Response.json([])), "frc3461");
  const activity = (eventKey, active) => runtime.fetch(new Request("https://team/activity", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461", "Content-Type": "application/json" },
    body: JSON.stringify({ event_key: eventKey, year: 2026, active }),
  }));
  assert.equal((await activity("2026eventa", true)).status, 200);
  assert.equal((await activity("2026eventb", true)).status, 200);
  let state = await runtime.fetch(new Request("https://team/state", {
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461" },
  }));
  let snapshot = await state.json();
  assert.deepEqual(snapshot.active_events, ["2026eventa", "2026eventb"]);
  assert.deepEqual(snapshot.polling, []);
  const firstUpdatedAt = storage.values.get("activity:active-events")["2026eventa"].updatedAt;
  await activity("2026eventa", true);
  assert.equal(storage.values.get("activity:active-events")["2026eventa"].updatedAt, firstUpdatedAt,
    "duplicate activation must be idempotent");
  await activity("2026eventa", false);
  state = await runtime.fetch(new Request("https://team/state", {
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461" },
  }));
  snapshot = await state.json();
  assert.deepEqual(snapshot.active_events, ["2026eventb"],
    "one event ending must not clear another active event");
  assert.deepEqual(snapshot.polling, []);
  await activity("2026eventb", false);
  state = await runtime.fetch(new Request("https://team/state", {
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": "frc3461" },
  }));
  snapshot = await state.json();
  assert.deepEqual(snapshot.active_events, []);
  assert.deepEqual(snapshot.polling, []);
});



test("TeamRuntime diagnostics do not initialize a TeamState projection", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461";
  let providerCalls = 0;
  const runtime = new TeamRuntime({ storage }, env(async () => {
    providerCalls += 1;
    return Response.json([]);
  }), teamKey);
  const beforeRead = new Map(storage.values);
  const response = await runtime.fetch(new Request("https://team/state?year=2026", {
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
    },
  }));
  assert.equal(response.status, 200, "an already-identified runtime can report diagnostics without a materialized TeamState projection");
  assert.equal((await response.json()).team_key, teamKey);
  assert.deepEqual([...storage.values], [...beforeRead], "diagnostics must not materialize a TeamState publication");
  assert.equal(storage.values.has("team-state:2026:publication"), false);
  assert.equal(providerCalls, 0);
  assert.equal(storage.alarmAt, null);
});


test("TeamRuntime calculates and persists its own TeamEventState", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461", eventKey = "2026unit";
  const runtime = new TeamRuntime({ storage }, env(async () => Response.json([])), teamKey);
  const eventState = {
    event_key: eventKey,
    event: { key: eventKey, name: "Unit Test", event_code: "unit", start_date: "2026-03-01", playoff_type: 0 },
    teams: [{ key: teamKey, team_number: 3461, nickname: "Test Team" }],
    event_teams: [{ event_key: eventKey, team_key: teamKey, sources: {} }],
    matches: [],
    sources: { teams: {}, event_teams: {}, matches: {} },
  };
  const comparisonInput = {
    state: "complete",
    team_count: 1,
    total_team_event_records: 1,
    processed_team_event_records: 1,
    unavailable_team_event_records: 0,
    discovery_pending_teams: 0,
    updated_at: 1_800_000_000_000,
    team_state_revisions: [{ team_key: teamKey, revision: 0 }],
    records: [{
      team_number: 3461,
      event: { event_key: eventKey, event_name: "Unit Test", short_name: "unit", start_date: "2026-03-01" },
      epa_total: 20,
      epa_unitless: 0.2,
      breakdown: { auto_epa: 5, teleop_epa: 10, endgame_epa: 5 },
      wins: 0, losses: 0, ties: 0, match_count: 0,
      fetched_at: 1_800_000_000_000,
      status: "ready",
    }],
  };
  const response = await runtime.fetch(new Request("https://team-runtime/event-analytics?year=2026", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contract_version: 1,
      event_key: eventKey,
      event_source_revision: 4,
      event_state: eventState,
      comparison_input: comparisonInput,
    }),
  }));
  assert.equal(response.status, 200);
  const published = await response.json();
  const saved = storage.values.get("team-event-state:" + eventKey);
  assert.deepEqual(published, {
    contract_version: 1,
    event_key: eventKey,
    team_key: teamKey,
    event_source_revision: 4,
    team_source_revision: 0,
    comparison_input_updated_at: comparisonInput.updated_at,
    team_event_revision: 1,
    state: saved,
  }, "the command returns the versioned result envelope and persisted canonical TeamEventState");
  assert.equal(response.headers.get("X-FieldView-Team-Event-Revision"), "1");
  assert.equal(response.headers.get("X-FieldView-Event-Source-Revision"), "4");
  assert.equal(response.headers.get("X-FieldView-Team-Source-Revision"), "0");
  assert.equal(response.headers.get("X-FieldView-Comparison-Input-Updated-At"), String(comparisonInput.updated_at));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(saved.team_key, teamKey);
  assert.equal(saved.event_key, eventKey);
  assert.equal(saved.analytics.team_key, teamKey);
  assert.deepEqual(saved.event_team_ref, {
    owner: "event-runtime", owner_id: eventKey, record_type: "event-team", record_id: teamKey, revision: 4,
  });
  assert.deepEqual(saved.match_refs, []);
  assert.equal("team" in saved, false);
  assert.equal("event_team" in saved, false);
  assert.equal("matches" in saved, false);
  assert.equal(storage.values.get("team-event-revision:" + eventKey), 1);
  const read = await runtime.fetch(new Request("https://team-runtime/event-state?event_key=" + eventKey + "&year=2026", {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(read.status, 200);
  assert.equal((await read.json()).analytics.team_key, teamKey);
  assert.equal(read.headers.get("X-FieldView-Analytics-Publication-Status"), "pending",
    "new TeamEventState is not considered published until EventRuntime acknowledges it");

  const { state: _state, ...acknowledgement } = published;
  const acknowledge = () => runtime.fetch(new Request("https://team-runtime/event-analytics/acknowledge?year=2026", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(acknowledgement),
  }));
  const acknowledged = await acknowledge();
  assert.equal(acknowledged.status, 200);
  assert.equal((await acknowledged.json()).acknowledged, true);
  const repeatedAcknowledgement = await acknowledge();
  assert.equal(repeatedAcknowledgement.status, 200);
  assert.equal((await repeatedAcknowledgement.json()).idempotent, true,
    "repeated acknowledgements are safe and do not change the TeamEventState revision");
  const staleAcknowledgement = await runtime.fetch(new Request("https://team-runtime/event-analytics/acknowledge?year=2026", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...acknowledgement, team_event_revision: acknowledgement.team_event_revision + 1 }),
  }));
  assert.equal(staleAcknowledgement.status, 409);
  assert.equal(storage.values.get("team-event-revision:" + eventKey), 1);
  assert.equal(storage.values.has("team-season-analytics:2026"), false,
    "acknowledgement invalidates any cached season aggregate without bumping canonical revision");
  const publishedRead = await runtime.fetch(new Request("https://team-runtime/event-state?event_key=" + eventKey + "&year=2026", {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(publishedRead.headers.get("X-FieldView-Analytics-Publication-Status"), "published");

  await storage.put("snapshot-revision", 1);
  const stale = await runtime.fetch(new Request("https://team-runtime/event-analytics?year=2026", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contract_version: 1,
      event_key: eventKey,
      event_source_revision: 4,
      event_state: eventState,
      comparison_input: comparisonInput,
    }),
  }));
  assert.equal(stale.status, 409);
  const unsupported = await runtime.fetch(new Request("https://team-runtime/event-analytics?year=2026", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contract_version: 2,
      event_key: eventKey,
      event_source_revision: 4,
      event_state: eventState,
      comparison_input: comparisonInput,
    }),
  }));
  assert.equal(unsupported.status, 400);
});


test("TeamRuntime season analytics GET is read-only and explicit refresh persists a revision-checked aggregate", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461", year = new Date().getUTCFullYear();
  storage.values.set("team-key", teamKey);
  const eventResource = teamResourceEndpoints(teamKey, year).find((resource) =>
    resource.provider === "tba" && resource.endpoint.includes("/events/"));
  assert.ok(eventResource);
  const eventKey = year + "test";
  storage.values.set("endpoint:" + eventResource.endpoint, {
    endpoint: eventResource.endpoint,
    status: "available",
    data: [{
      key: eventKey, name: "Test Event", event_type: 0,
      start_date: year + "-03-01", end_date: year + "-03-03", event_code: "test",
    }],
    providerData: [],
    etag: null,
    lastFetchedAt: Date.now(),
    expiresAt: null,
    revision: 1,
    validatorRevision: 1,
    lastAttemptAt: Date.now(),
    lastWebhookAt: null,
  });
  storage.values.set("team-event-state:" + eventKey, {
    event_key: eventKey,
    team_key: teamKey,
    sources: {},
    analytics: { match_evidence: [], performance: { completed_matches: 0, matches_seen: 0 } },
  });
  storage.values.set("team-event-state:" + eventKey + ":inputs", {
    event_source_revision: 4,
    team_source_revision: 0,
    comparison_input_updated_at: 123,
    publication_status: "pending",
  });
  storage.values.set("team-event-revision:" + eventKey, 1);
  let providerCalls = 0;
  let eventRuntimeCalls = 0;
  const runtime = new TeamRuntime({ storage }, {
    ...env(async () => {
      providerCalls += 1;
      return Response.json([]);
    }),
    EVENT_RUNTIME: {
      idFromName: (key) => key,
      get: () => ({ fetch: async () => {
        eventRuntimeCalls += 1;
        throw new Error("TeamRuntime season analytics must not call EventRuntime");
      } }),
    },
  }, teamKey);
  const response = await runtime.fetch(new Request("https://team-runtime/season-analytics?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(response.status, 404, "missing season analytics returns not found without implicit work");
  assert.deepEqual(await response.json(), { error: "Team season analytics publication not found" });
  assert.equal(storage.values.has("team-season-analytics:" + year), false);
  assert.equal(providerCalls, 0, "the analytics GET does not acquire provider data or calculate inline");
  assert.equal(storage.values.has("season-analytics:due:" + year), false);
  assert.equal(storage.alarmAt, null);
  const explicitRefresh = await runtime.fetch(new Request("https://team-runtime/season-analytics/refresh?year=" + year, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(explicitRefresh.status, 200);
  assert.equal(providerCalls, 0, "the analytics command calculates from already-owned canonical inputs");
  const refreshed = await runtime.fetch(new Request("https://team-runtime/season-analytics?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(refreshed.status, 200);
  const result = await refreshed.json();
  assert.equal(result.team, 3461);
  assert.equal(result.year, year);
  assert.equal(result.eventCount, 1);
  assert.equal(result.analyzedEventCount, 0,
    "a pending TeamEventState must not enter the season aggregate before EventRuntime publication");
  assert.equal(result.events[0].status, "pending");

  const acknowledgement = await runtime.fetch(new Request("https://team-runtime/event-analytics/acknowledge?year=" + year, {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contract_version: 1,
      event_key: eventKey,
      team_key: teamKey,
      event_source_revision: 4,
      team_source_revision: 0,
      comparison_input_updated_at: 123,
      team_event_revision: 1,
    }),
  }));
  assert.equal(acknowledgement.status, 200);
  assert.equal(storage.values.has("team-season-analytics:" + year), false,
    "acknowledgement invalidates the previously cached partial aggregate");
  const refreshAfterAcknowledgement = await runtime.fetch(new Request("https://team-runtime/season-analytics/refresh?year=" + year, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(refreshAfterAcknowledgement.status, 200);
  const publishedSeason = await runtime.fetch(new Request("https://team-runtime/season-analytics?year=" + year, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(publishedSeason.status, 200);
  const publishedResult = await publishedSeason.json();
  assert.equal(publishedResult.analyzedEventCount, 1);
  assert.equal(publishedResult.events[0].status, "ready");
  assert.equal(eventRuntimeCalls, 0, "season analytics must not read another runtime's state");
  assert.equal(storage.values.has("team-season-analytics:" + year), true,
    "the purpose-specific analytics publication must survive Durable Object eviction");
  const evictedRuntime = new TeamRuntime({ storage }, {
    ...env(async () => {
      providerCalls += 1;
      throw new Error("season analytics reads must not fetch providers after eviction");
    }),
    EVENT_RUNTIME: {
      idFromName: (key) => key,
      get: () => ({ fetch: async () => {
        eventRuntimeCalls += 1;
        throw new Error("season analytics must not read EventRuntime after eviction");
      } }),
    },
  }, teamKey);
  const afterEviction = await evictedRuntime.fetch(new Request(
    "https://team-runtime/season-analytics?year=" + year,
    { headers: { "X-FieldView-Team-Key": teamKey } },
  ));
  assert.equal(afterEviction.status, 200);
  assert.deepEqual(await afterEviction.json(), publishedResult);
  assert.equal(providerCalls, 0);
  assert.equal(eventRuntimeCalls, 0);

  // A source revision that changes while the aggregate is being built must
  // prevent the stale result from replacing the last committed publication.
  const cacheKey = "team-season-analytics:" + year;
  const previousPublication = storage.values.get(cacheKey);
  storage.values.set("team-event-revision:" + eventKey, 2);
  const originalGet = storage.get.bind(storage);
  let raced = false;
  storage.get = async (key) => {
    const value = await originalGet(key);
    if (key === "team-event-state:" + eventKey + ":inputs" && !raced) {
      raced = true;
      storage.values.set("team-event-revision:" + eventKey, 3);
    }
    return value;
  };
  const racingRuntime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("revision validation must not fetch providers");
  }), teamKey);
  const racingRefresh = await racingRuntime.fetch(new Request(
    "https://team-runtime/season-analytics/refresh?year=" + year,
    { method: "POST", headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey } },
  ));
  assert.equal(racingRefresh.status, 409);
  assert.equal(storage.values.get(cacheKey), previousPublication,
    "a stale build cannot overwrite the last committed analytics publication");
});


test("TeamRuntime readiness inspects freshness without acquiring provider work", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461", year = 2027, now = Date.now();
  storage.values.set("team-key", teamKey);
  const resources = teamResourceEndpoints(teamKey, year);
  for (const resource of resources) {
    storage.values.set("endpoint:" + resource.endpoint, {
      endpoint: resource.endpoint, status: "available", revision: 1,
      lastFetchedAt: now, expiresAt: now + 60_000,
    });
  }
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("readiness must not fetch providers inline");
  }), teamKey);
  const inspect = () => runtime.fetch(new Request("https://team-runtime/readiness?year=" + year, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));

  const fresh = await inspect();
  assert.equal(fresh.status, 200);
  const freshResult = await fresh.json();
  assert.equal(freshResult.state_valid, true);
  assert.equal(freshResult.refresh_required, false);
  assert.equal(freshResult.refresh_dispatched, false);
  assert.deepEqual(freshResult.stale_resources, []);
  assert.equal(storage.values.get("manual:poll-queue")?.length ?? 0, 0);
  assert.equal(storage.alarmAt, null);

  const staleEndpoint = resources[0].endpoint;
  storage.values.get("endpoint:" + staleEndpoint).expiresAt = Date.now() - 1;
  const stale = await inspect();
  assert.equal(stale.status, 200);
  const staleResult = await stale.json();
  assert.equal(staleResult.state_valid, true);
  assert.equal(staleResult.refresh_required, true);
  assert.equal(staleResult.refresh_dispatched, false);
  assert.deepEqual(staleResult.stale_resources, [staleEndpoint]);
  assert.equal(storage.values.get("manual:poll-queue")?.length ?? 0, 0);
  assert.equal(storage.alarmAt, null);
});

test("TeamRuntime readiness inspects provider resources; refresh does not require persisted TeamState", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461";
  const currentYear = new Date().getUTCFullYear(), historicalYear = currentYear - 1;
  const runtime = new TeamRuntime({ storage }, env(async () => Response.json([])), teamKey);
  const response = await runtime.fetch(new Request("https://team-runtime/snapshot?year=" + historicalYear, {
    headers: { "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(response.status, 200, "an existing TeamRuntime returns an incomplete historical TeamState projection");
  assert.equal((await response.json()).year, historicalYear);
  assert.equal(storage.values.has("team-state:" + currentYear + ":publication"), false);
  assert.equal(storage.values.has("team-state:" + historicalYear + ":publication"), false);
  const readiness = await runtime.fetch(new Request("https://team-runtime/readiness?year=" + historicalYear, {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(readiness.status, 200);
  assert.equal((await readiness.json()).refresh_required, true);
  assert.equal(storage.values.has("team-state:" + currentYear + ":publication"), false);
  assert.equal(storage.values.has("team-state:" + historicalYear + ":publication"), false);

  const historicalRefresh = await runtime.fetch(new Request("https://team-runtime/refresh?year=" + historicalYear, {
    method: "POST", headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(historicalRefresh.status, 200);
  assert.equal(storage.values.has("team-state:" + historicalYear + ":publication"), false,
    "explicit refresh stores provider resources, not a required normalized publication");

  const currentRefresh = await runtime.fetch(new Request("https://team-runtime/refresh?year=" + currentYear, {
    method: "POST", headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(currentRefresh.status, 200);
  assert.equal(storage.values.has("team-state:" + currentYear + ":publication"), false);
  assert.equal(storage.values.has("team-state:" + currentYear), false);
  assert.equal(storage.values.has("team-state:" + historicalYear), false);

  const refreshOnlyStorage = new MemoryStorage();
  const refreshOnlyRuntime = new TeamRuntime({ storage: refreshOnlyStorage }, env(async () => Response.json([])), teamKey);
  const refreshOnly = await refreshOnlyRuntime.fetch(new Request("https://team-runtime/refresh?year=" + currentYear, {
    method: "POST", headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey },
  }));
  assert.equal(refreshOnly.status, 200);
  assert.equal(refreshOnlyRuntime.hotSnapshots.size, 0,
    "provider acquisition must not build a TeamState before a snapshot read");
});


test("TeamRuntime refreshes Statbotics team-year and team-event resources after changed TBA team history", async () => {
  const storage = new MemoryStorage(), calls = [], teamKey = "frc3461";
  const runtime = new TeamRuntime({ storage }, env(async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("/team/frc3461")) {
      return Response.json({ key: teamKey, team_number: 3461, nickname: "Updated Team" }, { headers: { ETag: '"team-v2"' } });
    }
    if (String(url).endsWith("/team/frc3461/events/2026")) {
      return Response.json([{ key: "2026test" }], { headers: { ETag: '"events-v2"' } });
    }
    return Response.json([]);
  }), teamKey);

  const refresh = await runtime.fetch(new Request("https://team/refresh?year=2026", {
    method: "POST",
    headers: { Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(refresh.status, 200);
  const scheduled = [...storage.values.keys()].filter((key) => key.startsWith("task:"));
  assert.equal(scheduled.some((key) => key.includes("/team_year/")), false);
  assert.equal(scheduled.some((key) => key.includes("/team_events?")), false);
  assert.ok(calls.some((url) => url.includes("/team_year/3461/2026")), "a changed TBA team record triggers Statbotics team-year acquisition");
  assert.ok(calls.some((url) => url.includes("/team_events?team=3461&year=2026")), "a changed TBA event history triggers Statbotics team-event acquisition");
  const polling = [...storage.values.entries()].filter(([key]) => key.startsWith("task:"));
  assert.ok(polling.every(([key]) => !key.includes("/team_year/") && !key.includes("/team_events?")), "Statbotics resources remain event-driven after acquisition");
});





test("TeamRuntime does not accept EventRuntime-owned webhook updates", async () => {
  const storage = new MemoryStorage();
  const teamKey = "frc3461", eventKey = "2026test";
  const before = {
    event_key: eventKey,
    team_key: teamKey,
    sources: { team: {}, event_team: {}, matches: {} },
    match_refs: [{
      owner: "event-runtime", owner_id: eventKey, record_type: "match",
      record_id: "2026test_qm1", revision: 0,
    }],
  };
  storage.values.set("team-event-state:" + eventKey, structuredClone(before));
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("webhook handling must not perform provider fetches");
  }), teamKey);
  const response = await runtime.fetch(new Request("https://team/webhook", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin", "X-FieldView-Team-Key": teamKey,
      "X-FieldView-Event-Key": eventKey, "X-FieldView-Webhook-Id": "b".repeat(64),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message_type: "upcoming_match",
      message_data: {
        event_key: eventKey, match_key: "2026test_qm1",
        team_keys: [teamKey], scheduled_time: 200, predicted_time: 250,
      },
    }),
  }));
  assert.equal(response.status, 404);
  assert.deepEqual(storage.values.get("team-event-state:" + eventKey), before);
  assert.equal(storage.values.get("team-event-revision:" + eventKey), undefined);
});


test("TeamRuntime analytics season input GET is read-only and preparation is explicit", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461", year = 2026;
  storage.values.set("team-key", teamKey);
  let providerCalls = 0;
  const runtime = new TeamRuntime({ storage }, env(async () => {
    providerCalls += 1;
    throw new Error("analytics input preparation must not fetch providers");
  }), teamKey);
  const headers = {
    Authorization: "Bearer admin",
    "X-FieldView-Team-Key": teamKey,
  };
  const beforeRead = new Map(storage.values);
  const missing = await runtime.fetch(new Request(
    "https://team-runtime/analytics-season-input?year=" + year, { headers },
  ));
  assert.equal(missing.status, 200);
  assert.equal((await missing.json()).team_state.team_key, teamKey);
  assert.deepEqual([...storage.values], [...beforeRead],
    "an analytics input GET derives an incomplete TeamState without persistent writes");

  const resource = teamResourceEndpoints(teamKey, year)[0];
  const fetchedAt = Date.now();
  storage.values.set("endpoint:" + resource.endpoint, {
    endpoint: resource.endpoint, status: "available", data: null, providerData: null,
    revision: 1, validatorRevision: 1, lastFetchedAt: fetchedAt,
    lastAttemptAt: fetchedAt, lastWebhookAt: null, expiresAt: fetchedAt + 60_000,
    etag: '"team-v1"',
  });
  storage.values.set("snapshot-revision", 1);
  const prepared = await runtime.fetch(new Request(
    "https://team-runtime/analytics-season-input/prepare?year=" + year,
    { method: "POST", headers },
  ));
  assert.equal(prepared.status, 200);
  assert.equal(storage.values.has("team-state:" + year + ":publication"), false,
    "preparation returns a normalized projection without persisting it");
  assert.equal(providerCalls, 0);

  const beforePublishedRead = new Map(storage.values);
  const read = await runtime.fetch(new Request(
    "https://team-runtime/analytics-season-input?year=" + year, { headers },
  ));
  assert.equal(read.status, 200);
  const input = await read.json();
  assert.equal(input.team_key, teamKey);
  assert.equal(input.team_source_revision, 1);
  assert.equal(input.team_state.team_key, teamKey);
  assert.deepEqual([...storage.values], [...beforePublishedRead],
    "reading a current analytics input must not write to Durable Object storage");

  const currentEndpoint = storage.values.get("endpoint:" + resource.endpoint);
  storage.values.set("endpoint:" + resource.endpoint, { ...currentEndpoint, status: "failed" });
  const beforeStaleRead = new Map(storage.values);
  const staleRead = await runtime.fetch(new Request(
    "https://team-runtime/analytics-season-input?year=" + year, { headers },
  ));
  assert.equal(staleRead.status, 200,
    "the read-time projection exposes last-good data and current stale source metadata");
  assert.deepEqual([...storage.values], [...beforeStaleRead],
    "a stale analytics input GET must report the conflict without repairing or rewriting storage");
  assert.equal(providerCalls, 0);
  const staleInput = await staleRead.json();
  assert.equal(staleInput.team_state.sources.tba_team.status, "failed");
});


test("TeamRuntime diagnostics GET does not implicitly materialize TeamState", async () => {
  const storage = new MemoryStorage(), teamKey = "frc3461";
  storage.values.set("team-key", teamKey);
  let providerCalls = 0;
  const runtime = new TeamRuntime({ storage }, env(async () => {
    providerCalls += 1;
    throw new Error("diagnostics must not acquire provider data");
  }), teamKey);
  const beforeRead = new Map(storage.values);
  const response = await runtime.fetch(new Request("https://team-runtime/state?year=2026", {
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
    },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual([...storage.values], [...beforeRead],
    "admin diagnostics are inspection-only and must not publish an empty TeamState");
  assert.equal(providerCalls, 0);
});


test("TeamRuntime returns 404 for unregistered public reads without binding identity", async () => {
  const storage = new MemoryStorage();
  let providerCalls = 0;
  const runtime = new TeamRuntime({ storage }, env(async () => {
    providerCalls += 1;
    throw new Error("an unregistered public read must not fetch providers");
  }));
  const response = await runtime.fetch(new Request("https://team-runtime/snapshot?year=2026", {
    headers: { "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal(response.status, 404);
  assert.equal(storage.values.has("team-key"), false);
  assert.equal(providerCalls, 0);
});

test("explicit TeamRuntime registration binds identity once without provider acquisition", async () => {
  const storage = new MemoryStorage();
  let providerCalls = 0;
  let writes = 0;
  const originalPut = storage.put.bind(storage);
  storage.put = async (key, value) => {
    writes += 1;
    return originalPut(key, value);
  };
  const teamKey = "frc3461";
  const runtime = new TeamRuntime({ storage }, {
    ...env(async () => {
      providerCalls += 1;
      throw new Error("registration must not acquire provider data");
    }),
  });

  const register = () => runtime.fetch(new Request("https://team-runtime/register", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
    },
  }));

  const first = await register();
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { team_key: teamKey, registered: true });
  assert.equal(storage.values.get("team-key"), teamKey);
  assert.equal(writes, 1, "first registration persists the canonical identity once");

  const second = await register();
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { team_key: teamKey, registered: true });
  assert.equal(writes, 1, "repeated registration is idempotent and does not rewrite identity");
  assert.equal(providerCalls, 0, "registration never polls providers");
});

test("TeamRuntime registration rejects unauthorized and mismatched identities without rebinding", async () => {
  const storage = new MemoryStorage();
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("registration must not fetch providers");
  }));
  const unauthorized = await runtime.fetch(new Request("https://team-runtime/register", {
    method: "POST",
    headers: { "X-FieldView-Team-Key": "frc3461" },
  }));
  assert.equal(unauthorized.status, 401);
  assert.equal(storage.values.has("team-key"), false);

  const authorized = await runtime.fetch(new Request("https://team-runtime/register", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": "frc3461",
    },
  }));
  assert.equal(authorized.status, 200);

  const mismatch = await runtime.fetch(new Request("https://team-runtime/register", {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": "frc9999",
    },
  }));
  assert.equal(mismatch.status, 400);
  assert.equal(storage.values.get("team-key"), "frc3461");
});


test("TeamRuntime baseline readiness treats FRC-Colors as optional while full hydration requires the resource set", async () => {
  const storage = new MemoryStorage();
  const teamKey = "frc3461", year = 2026, now = Date.now();
  storage.values.set("team-key", teamKey);
  const colorsEndpoint = FRC_COLORS_ENDPOINTS.team(3461);
  for (const { endpoint } of teamResourceEndpoints(teamKey, year).filter((resource) => resource.endpoint !== colorsEndpoint)) {
    storage.values.set("endpoint:" + endpoint, {
      endpoint, status: "available", data: [], providerData: [], etag: null,
      lastFetchedAt: now, expiresAt: null, revision: 1, validatorRevision: 1,
      lastAttemptAt: now, lastWebhookAt: null,
    });
  }
  storage.values.set("endpoint:" + colorsEndpoint, {
    endpoint: colorsEndpoint, status: "failed", data: null, providerData: null, etag: null,
    lastFetchedAt: null, expiresAt: null, revision: 0, validatorRevision: 0,
    lastAttemptAt: now, lastWebhookAt: null,
  });
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("readiness must not acquire provider data");
  }), teamKey);
  const request = (body) => new Request("https://team/readiness?year=" + year, {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const baseline = await runtime.fetch(request({}));
  assert.equal(baseline.status, 200);
  const baselineBody = await baseline.json();
  assert.equal(baselineBody.state_valid, true);
  assert.equal(baselineBody.hydration_scope, "baseline");
  assert.equal(baselineBody.refresh_required, false);
  const full = await runtime.fetch(request({ require_full_hydration: true }));
  assert.equal(full.status, 200);
  const fullBody = await full.json();
  assert.equal(fullBody.state_valid, true,
    "all required full-hydration resources can be ready while optional FRC-Colors has failed");
  assert.equal(fullBody.hydration_scope, "full");
  assert.equal(fullBody.refresh_required, false);
  assert.equal(fullBody.stale_resources.includes(colorsEndpoint), false);
});


test("TeamRuntime accepts required team baseline and optional FRC-Colors only", async () => {
  const storage = new MemoryStorage();
  const teamKey = "frc3461", year = 2026, now = Date.now();
  const resource = (endpoint, status = "available") => ({
    endpoint, status, data: status === "available" ? {} : null,
    providerData: status === "available" ? {} : null, etag: null,
    lastFetchedAt: status === "available" ? now : null, expiresAt: null,
    revision: status === "available" ? 1 : 0, validatorRevision: status === "available" ? 1 : 0,
    lastAttemptAt: now, lastWebhookAt: null,
  });
  const runtime = new TeamRuntime({ storage }, env(async () => {
    throw new Error("bootstrap handoff must not fetch providers");
  }), teamKey);
  const request = (resources, bootstrapId) => new Request("https://team-runtime/bootstrap?year=" + year, {
    method: "POST",
    headers: {
      Authorization: "Bearer admin",
      "X-FieldView-Team-Key": teamKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      version: 1, bootstrap_id: bootstrapId, kind: "team", key: teamKey,
      year, acquired_at: now, resources,
    }),
  });
  const colorsEndpoint = FRC_COLORS_ENDPOINTS.team(3461);
  const baseline = await runtime.fetch(request([
    resource(TBA_ENDPOINTS.team(teamKey)),
    resource(TBA_ENDPOINTS.teamEvents(teamKey, year)),
    resource(colorsEndpoint, "failed"),
  ], "test:team-baseline"));
  assert.equal(baseline.status, 200);
  assert.equal((await baseline.json()).accepted, true);
  const extra = await runtime.fetch(request([
    resource(TBA_ENDPOINTS.team(teamKey)),
    resource(TBA_ENDPOINTS.teamEvents(teamKey, year)),
    resource(TBA_ENDPOINTS.teamDistricts(teamKey)),
  ], "test:team-extra"));
  assert.equal(extra.status, 400, "deferred team resources cannot be included in baseline bootstrap");
});
