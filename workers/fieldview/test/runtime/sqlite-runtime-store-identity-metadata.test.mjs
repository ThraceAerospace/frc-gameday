import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  DURABLE_OBJECT_SQL_SCHEMA,
  SqliteRuntimeStore,
} from "../../src/runtime/sqlite-runtime-store.ts";
import { TEAM_RUNTIME_SQL_SCHEMA } from "../../src/runtime/team-runtime-schema.ts";

function createSqliteStorage() {
  const database = new DatabaseSync(":memory:");
  const sql = {
    exec(statement, ...bindings) {
      const trimmed = statement.trim();
      if (trimmed.toUpperCase().startsWith("PRAGMA")) {
        const rows = database.prepare(statement).all(...bindings).map((row) => ({ ...row }));
        return { toArray: () => rows, rowsWritten: 0 };
      }
      if (bindings.length === 0 && !trimmed.toUpperCase().startsWith("SELECT")) {
        database.exec(statement);
        return { toArray: () => [], rowsWritten: 0 };
      }
      const prepared = database.prepare(statement);
      if (prepared.columns().length > 0) {
        const rows = prepared.all(...bindings).map((row) => ({ ...row }));
        return { toArray: () => rows, rowsWritten: 0 };
      }
      const result = prepared.run(...bindings);
      return { toArray: () => [], rowsWritten: Number(result.changes) };
    },
  };
  const storage = {
    sql,
    async get() { return undefined; },
    async put() {},
    async list() { return new Map(); },
    async delete() { return true; },
    async transaction(callback) { return callback(this); },
    transactionSync(callback) { return callback(); },
  };
  return { storage, database };
}

function endpointState(endpoint, data) {
  return {
    endpoint,
    status: "available",
    data,
    providerData: data,
    etag: '"v1"',
    lastFetchedAt: 1_800_000_000_000,
    expiresAt: null,
    revision: 1,
    validatorRevision: 1,
    lastAttemptAt: 1_800_000_000_000,
    lastWebhookAt: null,
  };
}

test("numeric team identifiers are not persisted as season years", async () => {
  const { storage, database } = createSqliteStorage();
  database.exec(DURABLE_OBJECT_SQL_SCHEMA);
  database.exec(TEAM_RUNTIME_SQL_SCHEMA);
  const store = new SqliteRuntimeStore(storage, "team");
  store.initialize();

  await store.put(
    "endpoint:/team/3461",
    endpointState("/team/3461", { team_number: 3461, nickname: "Example" }),
  );
  await store.put(
    "endpoint:team_year/3461/2026",
    endpointState("team_year/3461/2026", { team: 3461, year: 2026 }),
  );

  const colors = database.prepare(
    "SELECT season_year FROM provider_resources WHERE storage_key = ?",
  ).get("endpoint:/team/3461");
  const statbotics = database.prepare(
    "SELECT season_year FROM provider_resources WHERE storage_key = ?",
  ).get("endpoint:team_year/3461/2026");

  assert.equal(colors.season_year, null);
  assert.equal(statbotics.season_year, 2026);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  database.close();
});
