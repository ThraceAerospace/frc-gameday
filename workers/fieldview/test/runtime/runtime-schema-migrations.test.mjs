import assert from "node:assert/strict";
import test from "node:test";
import { migrateRuntimeSchemaBatch } from "../../src/runtime/runtime-schema-migrations.ts";

function namespace(kind, failures = new Set()) {
  const calls = [];
  return {
    calls,
    idFromName(name) { return name; },
    get(id) {
      return { async fetch(request) {
        calls.push({ id, path: new URL(request.url).pathname, method: request.method });
        if (failures.has(id)) return Response.json({ error: "simulated failure" }, { status: 500 });
        return Response.json({ kind, key: id, schema_version: kind === "team" ? 7 : 8 });
      } };
    },
  };
}

test("fleet schema migration processes one registry page and returns a resumable cursor", async () => {
  const entries = [
    "registry/runtime-teams/frc1.json",
    "registry/runtime-teams/frc2.json",
    "registry/runtime-teams/invalid.json",
    "registry/runtime-teams/frc3.json",
  ];
  const teamNamespace = namespace("team", new Set(["frc2"]));
  const env = {
    RUNTIME_ADMIN_TOKEN: "test-token",
    TEAM_RUNTIME: teamNamespace,
    DISCOVERY_STORAGE: {
      async get() { return undefined; },
      async put() {},
      async list({ prefix, startAfter, limit }) {
        const keys = entries.filter((key) => key.startsWith(prefix) && (!startAfter || key > startAfter)).slice(0, limit);
        return new Map(keys.map((key) => [key, "{}"]));
      },
      async delete() { return true; },
    },
  };

  const result = await migrateRuntimeSchemaBatch(env, "team", null, 2);
  assert.equal(result.kind, "team");
  assert.equal(result.scanned, 2);
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.next_cursor, "registry/runtime-teams/frc2.json");
  assert.deepEqual(result.results.map((item) => item.key), ["frc1", "frc2"]);
  assert.equal(result.results[0].schema_version, 7);
  assert.equal(result.results[1].error, "simulated failure");
  assert.equal(teamNamespace.calls.length, 2);
});

test("fleet schema migration can resume after the last registry key", async () => {
  const eventNamespace = namespace("event");
  const env = {
    RUNTIME_ADMIN_TOKEN: "test-token",
    EVENT_RUNTIME: eventNamespace,
    DISCOVERY_STORAGE: {
      async get() { return undefined; },
      async put() {},
      async list({ prefix, startAfter }) {
        const keys = ["registry/runtime-events/2027rikin.json"]
          .filter((key) => key.startsWith(prefix) && (!startAfter || key > startAfter));
        return new Map(keys.map((key) => [key, "{}"]));
      },
      async delete() { return true; },
    },
  };

  const result = await migrateRuntimeSchemaBatch(env, "event", "registry/runtime-events/2027rikin.json");
  assert.equal(result.scanned, 0);
  assert.equal(result.succeeded, 0);
  assert.equal(result.next_cursor, null);
  assert.equal(eventNamespace.calls.length, 0);
});
