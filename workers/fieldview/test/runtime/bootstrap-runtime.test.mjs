import assert from "node:assert/strict";
import test from "node:test";
import { EventRuntime } from "../../src/runtime/event-runtime.ts";
import { TeamRuntime } from "../../src/runtime/team-runtime.ts";
import { TBAApiClient } from "../../../../packages/providers/tba/src/client.ts";
import { FRCColorsApiClient } from "../../../../packages/providers/frc-colors/src/client.ts";
import { createEndpointState } from "../../src/runtime/endpoint-state.ts";

class MemoryStorage {
  values = new Map();
  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, value); }
  async list({ prefix = "" } = {}) {
    return new Map([...this.values].filter(([key]) => key.startsWith(prefix)));
  }
  async delete(key) { return this.values.delete(key); }
  tail = Promise.resolve();
  async transaction(callback) {
    const previous = this.tail;
    let release;
    this.tail = new Promise((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); }
    finally { release(); }
  }
}

function resource(endpoint, data, acquiredAt) {
  return {
    ...createEndpointState(endpoint),
    status: "available",
    data,
    providerData: data,
    etag: null,
    lastFetchedAt: acquiredAt,
    expiresAt: null,
    revision: 1,
    validatorRevision: 1,
    lastAttemptAt: acquiredAt,
  };
}

const adminHeaders = (identityHeader, key) => ({
  Authorization: "Bearer admin",
  "Content-Type": "application/json",
  [identityHeader]: key,
});

test("EventRuntime accepts and idempotently republishes a workflow bootstrap", async () => {
  const key = "2027boot";
  const acquiredAt = Date.now();
  const storage = new MemoryStorage();
  const eventEndpoint = TBAApiClient.eventPath(key);
  const event = {
    key, name: "Bootstrap Test", year: 2027,
    start_date: "2027-04-01", end_date: "2027-04-03",
    timezone: "America/New_York", event_type: 0,
  };
  const endpoints = [eventEndpoint, TBAApiClient.eventTeamsPath(key)];
  const resources = endpoints.map((endpoint) => resource(
    endpoint, endpoint === eventEndpoint ? event : [], acquiredAt,
  ));
  const bundle = {
    version: 1, bootstrap_id: "event-bootstrap-1", kind: "event",
    key, year: 2027, acquired_at: acquiredAt, resources,
  };
  const runtime = new EventRuntime({ storage }, {
    TBA_API_KEY: "test",
    TBA_API_BASE_URL: "https://www.thebluealliance.com/api/v3",
    STATBOTICS_API_BASE_URL: "https://api-statbotics.popcornpenguins.com",
    FRC_COLORS_API_BASE_URL: "https://api.frc-colors.com/v1", TBA_WEBHOOK_SECRET: "unused", RUNTIME_ADMIN_TOKEN: "admin",
    fetcher: async () => { throw new Error("bootstrap must not refetch providers"); },
  }, key);
  const request = () => new Request("https://event-runtime/bootstrap", {
    method: "POST", headers: adminHeaders("X-FieldView-Event-Key", key),
    body: JSON.stringify(bundle),
  });

  const first = await runtime.fetch(request());
  assert.equal(first.status, 200);
  assert.equal((await first.json()).duplicate, false);
  assert.ok(storage.values.has("endpoint:" + eventEndpoint));
  assert.equal(storage.values.has("event-state:publication"), false,
    "bootstrap stores provider resources without materializing EventState");
  const snapshot = await runtime.fetch(new Request("https://event-runtime/snapshot", {
    headers: { "X-FieldView-Event-Key": key },
  }));
  assert.equal(snapshot.status, 200);
  assert.equal((await snapshot.json()).event.key, key);
  assert.equal(storage.values.has("event-state:publication"), false,
    "a read-time projection is not persisted");
  const revision = storage.values.get("snapshot-revision");

  const second = await runtime.fetch(request());
  assert.equal(second.status, 200);
  assert.equal((await second.json()).duplicate, true);
  assert.equal(storage.values.get("snapshot-revision"), revision);
});

test("TeamRuntime accepts and idempotently republishes a year-scoped bootstrap", async () => {
  const key = "frc3461", year = 2027, acquiredAt = Date.now();
  const storage = new MemoryStorage();
  const endpoints = [
    TBAApiClient.teamPath(key), TBAApiClient.teamEventsPath(key, year), FRCColorsApiClient.teamPath(3461),
  ];
  const resources = endpoints.map((endpoint, index) => resource(
    endpoint,
    index === 0 ? { key, team_number: 3461, name: "Bootstrap Team" } : index === 1 ? [] : {},
    acquiredAt,
  ));
  const bundle = {
    version: 1, bootstrap_id: "team-bootstrap-1", kind: "team",
    key, year, acquired_at: acquiredAt, resources,
  };
  const runtime = new TeamRuntime({ storage }, {
    TBA_API_KEY: "test",
    TBA_API_BASE_URL: "https://www.thebluealliance.com/api/v3",
    STATBOTICS_API_BASE_URL: "https://api-statbotics.popcornpenguins.com",
    FRC_COLORS_API_BASE_URL: "https://api.frc-colors.com/v1", RUNTIME_ADMIN_TOKEN: "admin",
    fetcher: async () => { throw new Error("bootstrap must not refetch providers"); },
  }, key);
  const request = () => new Request("https://team-runtime/bootstrap?year=" + year, {
    method: "POST", headers: adminHeaders("X-FieldView-Team-Key", key),
    body: JSON.stringify(bundle),
  });

  const first = await runtime.fetch(request());
  assert.equal(first.status, 200);
  assert.equal((await first.json()).duplicate, false);
  assert.ok(storage.values.has("endpoint:" + endpoints[0]));
  assert.equal(storage.values.has("team-state:" + year + ":publication"), false,
    "bootstrap stores provider resources without materializing TeamState");
  const snapshot = await runtime.fetch(new Request("https://team-runtime/snapshot?year=" + year, {
    headers: { "X-FieldView-Team-Key": key },
  }));
  assert.equal(snapshot.status, 200);
  assert.equal((await snapshot.json()).team.team_number, 3461);
  assert.equal(storage.values.has("team-state:" + year + ":publication"), false,
    "a read-time projection is not persisted");
  const revision = storage.values.get("snapshot-revision");

  const second = await runtime.fetch(request());
  assert.equal(second.status, 200);
  assert.equal((await second.json()).duplicate, true);
  assert.equal(storage.values.get("snapshot-revision"), revision);
});

test("TeamRuntime rejects a bootstrap older than a webhook update", async () => {
  const key = "frc3461", year = 2027, acquiredAt = Date.now();
  const storage = new MemoryStorage();
  const endpoints = [
    TBAApiClient.teamPath(key), TBAApiClient.teamEventsPath(key, year), FRCColorsApiClient.teamPath(3461),
  ];
  const resources = endpoints.map((endpoint, index) => resource(
    endpoint,
    index === 0 ? { key, team_number: 3461, name: "Workflow Team" } : index === 1 ? [] : {},
    acquiredAt,
  ));
  const firstEndpoint = endpoints[0];
  const newerWebhookState = {
    ...createEndpointState(firstEndpoint),
    status: "available",
    data: { key, team_number: 3461, name: "Webhook Team" },
    providerData: null,
    lastFetchedAt: null,
    lastWebhookAt: acquiredAt + 10,
    lastAttemptAt: acquiredAt + 10,
    revision: 1,
  };
  storage.values.set("endpoint:" + firstEndpoint, newerWebhookState);
  const bundle = {
    version: 1, bootstrap_id: "team-bootstrap-stale", kind: "team",
    key, year, acquired_at: acquiredAt, resources,
  };
  const runtime = new TeamRuntime({ storage }, {
    TBA_API_KEY: "test",
    TBA_API_BASE_URL: "https://www.thebluealliance.com/api/v3",
    STATBOTICS_API_BASE_URL: "https://api-statbotics.popcornpenguins.com",
    FRC_COLORS_API_BASE_URL: "https://api.frc-colors.com/v1", RUNTIME_ADMIN_TOKEN: "admin",
    fetcher: async () => { throw new Error("stale bootstrap must not fetch providers"); },
  }, key);
  const response = await runtime.fetch(new Request("https://team-runtime/bootstrap?year=" + year, {
    method: "POST", headers: adminHeaders("X-FieldView-Team-Key", key),
    body: JSON.stringify(bundle),
  }));
  assert.equal(response.status, 409);
  assert.equal(storage.values.get("endpoint:" + firstEndpoint).data.name, "Webhook Team");
});
