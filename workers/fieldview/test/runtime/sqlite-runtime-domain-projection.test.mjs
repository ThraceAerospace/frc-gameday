import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DURABLE_OBJECT_SQL_SCHEMA, SqliteRuntimeStore } from "../../src/runtime/sqlite-runtime-store.ts";
import { EVENT_RUNTIME_SQL_SCHEMA } from "../../src/runtime/event-runtime-schema.ts";
import { TEAM_RUNTIME_SQL_SCHEMA } from "../../src/runtime/team-runtime-schema.ts";

function wrapSqliteDatabase(database) {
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

function createSqliteStorage() {
  return wrapSqliteDatabase(new DatabaseSync(":memory:"));
}

function endpointState(endpoint, data, validatorRevision = 1, revision = 1) {
  return {
    endpoint,
    status: "available",
    data,
    providerData: data,
    etag: `"${validatorRevision}"`,
    lastFetchedAt: 1_800_000_000_000 + validatorRevision,
    expiresAt: null,
    revision,
    validatorRevision,
    lastAttemptAt: 1_800_000_000_000 + validatorRevision,
    lastWebhookAt: null,
  };
}

test("EventRuntime writes typed event, match, alliance, score, video and Statbotics rows", async () => {
  const { storage, database } = createSqliteStorage();
  const store = new SqliteRuntimeStore(storage, "event");
  store.initialize();

  const event = {
    key: "2026rikin",
    name: "Riverside Robotics Invitational",
    event_type: 99,
    city: "Riverside",
    state_prov: "CA",
    country: "USA",
    start_date: "2026-03-20",
    end_date: "2026-03-22",
    timezone: "America/Los_Angeles",
  };
  await store.put("endpoint:/event/2026rikin", endpointState("/event/2026rikin", event));

  const match = {
    key: "2026rikin_qm1",
    comp_level: "qm",
    set_number: 1,
    match_number: 1,
    time: 1_800_000_000,
    actual_time: 1_800_000_030,
    alliances: {
      red: { score: 120, team_keys: ["frc123", "frc456"], surrogate_team_keys: ["frc456"], dq_team_keys: [] },
      blue: { score: 95, team_keys: ["frc789"], surrogate_team_keys: [], dq_team_keys: ["frc789"] },
    },
    score_breakdown: {
      red: { autoPoints: 24, endGameBonusAchieved: true },
      blue: { autoPoints: 18, endGameBonusAchieved: false },
    },
    videos: [{ type: "youtube", key: "abc123" }],
  };
  await store.put("endpoint:/event/2026rikin/matches", endpointState("/event/2026rikin/matches", [match]));
  await store.put(
    "endpoint:/event/2026rikin/teams",
    endpointState("/event/2026rikin/teams", [{ key: "frc123" }, { key: "frc456" }]),
  );

  const statboticsMatch = {
    key: "2026rikin_qm1",
    comp_level: "qm",
    set_number: 1,
    match_number: 1,
    time: 1_800_000_000,
    predicted_time: 1_800_000_005,
    status: "completed",
    result: { winner: "red", red_score: 120, blue_score: 95 },
    pre_epas: { "123": { epa: 10.5, auto_epa: 2.5, teleop_epa: 7, endgame_epa: 1 } },
    epas: { "123": { epa: 12.25, auto_epa: 3, teleop_epa: 8, endgame_epa: 1.25 } },
  };
  await store.put(
    "endpoint:/matches?event=2026rikin",
    endpointState("/matches?event=2026rikin", [statboticsMatch]),
  );

  assert.deepEqual(
    database.prepare("SELECT event_key, name, city FROM event_metadata").all().map((row) => ({ ...row })),
    [{ event_key: "2026rikin", name: "Riverside Robotics Invitational", city: "Riverside" }],
  );
  assert.deepEqual(
    database.prepare("SELECT match_key, comp_level, set_number, match_number FROM event_matches").all().map((row) => ({ ...row })),
    [{ match_key: "2026rikin_qm1", comp_level: "qm", set_number: 1, match_number: 1 }],
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_match_alliance_teams").get().count, 3);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_match_alliances").get().count, 2);
  assert.deepEqual(
    { ...database.prepare("SELECT red_score, blue_score FROM event_matches").get() },
    { red_score: 120, blue_score: 95 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_match_score_breakdowns").get().count, 4);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_match_videos").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_teams").get().count, 2);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_statbotics_matches").get().count, 1);
  assert.deepEqual(
    database.prepare("SELECT team_number, pre_epa, post_epa FROM event_match_statbotics_team_epa").all().map((row) => ({ ...row })),
    [{ team_number: 123, pre_epa: 10.5, post_epa: 12.25 }],
  );

  const matchColumns = database.prepare("PRAGMA table_info(event_matches)").all().map((row) => row.name);
  const eventColumns = database.prepare("PRAGMA table_info(event_metadata)").all().map((row) => row.name);
  assert.equal(matchColumns.includes("record_json"), false);
  assert.equal(eventColumns.includes("record_json"), false);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_provider_responses").get().count, 4);
  const persistedMatches = await store.get("endpoint:/event/2026rikin/matches");
  assert.equal(persistedMatches.data[0].alliances.red.score, 120);
  assert.equal(persistedMatches.data[0].alliances.red.team_keys[1], "frc456");
  assert.equal(persistedMatches.data[0].alliances.red.surrogate_team_keys[0], "frc456");
  assert.equal(persistedMatches.data[0].score_breakdown.red.endGameBonusAchieved, true);
  assert.deepEqual(persistedMatches.providerData, [match]);
  const listed = await store.list({ prefix: "endpoint:" });
  assert.equal(listed.has("endpoint:/event/2026rikin/matches"), true);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  const endpointColumns = database.prepare("PRAGMA table_info(provider_resources)").all().map((row) => row.name);
  assert.equal(endpointColumns.includes("payload_json"), false);
  database.close();
});

test("TeamRuntime writes typed team metadata, season events and event-match references", async () => {
  const { storage, database } = createSqliteStorage();
  const store = new SqliteRuntimeStore(storage, "team");
  store.initialize();

  const team = {
    team_number: 123,
    nickname: "Example Robotics",
    name: "Example Robotics",
    city: "Riverside",
    state_prov: "CA",
    country: "USA",
    website: "https://example.org",
    rookie_year: 2010,
  };
  await store.put("endpoint:/team/frc123", endpointState("/team/frc123", team));
  await store.put(
    "endpoint:/team/frc123/events/2026",
    endpointState("/team/frc123/events/2026", [
      { key: "2026rikin", name: "Riverside Invitational" },
      { key: "2026cmptx", name: "Championship" },
    ]),
  );
  await store.put(
    "endpoint:/team/frc123/event/2026rikin/matches",
    endpointState("/team/frc123/event/2026rikin/matches", [
      { key: "2026rikin_qm1" },
      { key: "2026rikin_qm2" },
    ]),
  );

  assert.deepEqual(
    database.prepare("SELECT team_key, team_number, nickname, city FROM team_metadata").all().map((row) => ({ ...row })),
    [{ team_key: "frc123", team_number: 123, nickname: "Example Robotics", city: "Riverside" }],
  );
  assert.deepEqual(
    database.prepare("SELECT event_key, event_order FROM team_season_events ORDER BY event_order").all().map((row) => ({ ...row })),
    [{ event_key: "2026rikin", event_order: 0 }, { event_key: "2026cmptx", event_order: 1 }],
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM team_event_matches").get().count, 2);
  const persistedTeamMatches = await store.get("endpoint:/team/frc123/event/2026rikin/matches");
  assert.deepEqual(persistedTeamMatches.data.map((item) => item.key), ["2026rikin_qm1", "2026rikin_qm2"]);

  const eventColumns = database.prepare("PRAGMA table_info(team_season_events)").all().map((row) => row.name);
  const metadataColumns = database.prepare("PRAGMA table_info(team_season_metadata)").all().map((row) => row.name);
  assert.equal(eventColumns.includes("record_json"), false);
  assert.equal(metadataColumns.includes("record_json"), false);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM team_provider_responses").get().count, 2);
  await store.put("source:/team/frc123:v1", {
    endpoint: "/team/frc123", validatorRevision: 1, retrievedAt: 1_800_000_000_001,
    etag: '"1"', payloadDigest: "test-digest", data: team,
  });
  const persistedTeam = await store.get("endpoint:/team/frc123");
  assert.equal(persistedTeam.data.nickname, "Example Robotics");
  assert.deepEqual(persistedTeam.providerData, team);
  const resourceHead = database.prepare("SELECT resource_id FROM provider_resources WHERE storage_key = ?").get("endpoint:/team/frc123");
  const representation = database.prepare("SELECT resource_id FROM provider_representations WHERE storage_key = ?").get("source:/team/frc123:v1");
  const teamMetadataResource = database.prepare("SELECT source_resource_id FROM team_metadata WHERE team_key = ?").get("frc123");
  assert.equal(typeof resourceHead.resource_id, "number");
  assert.equal(representation.resource_id, resourceHead.resource_id);
  assert.equal(teamMetadataResource.source_resource_id, resourceHead.resource_id);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  const endpointColumns = database.prepare("PRAGMA table_info(provider_resources)").all().map((row) => row.name);
  assert.equal(endpointColumns.includes("payload_json"), false);
  database.close();
});

test("v3 EventRuntime and TeamRuntime databases migrate to typed v6 tables idempotently", () => {
  for (const [schemaKind, runtimeSchema, legacyColumns] of [
    ["event", EVENT_RUNTIME_SQL_SCHEMA, [["event_metadata", "record_json"], ["event_matches", "record_json"]]],
    ["team", TEAM_RUNTIME_SQL_SCHEMA, [["team_season_metadata", "record_json"], ["team_season_events", "record_json"]]],
  ]) {
    const database = new DatabaseSync(":memory:");
    database.exec(DURABLE_OBJECT_SQL_SCHEMA);
    database.exec(runtimeSchema);
    database.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(3, 1);
    const { storage } = wrapSqliteDatabase(database);
    const store = new SqliteRuntimeStore(storage, schemaKind);
    store.initialize();
    store.initialize();

    for (const [table, column] of legacyColumns) {
      const columns = database.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
      assert.equal(columns.includes(column), false, `${schemaKind}.${table} should no longer contain ${column}`);
    }
    assert.equal(database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get().version, 6);
    database.close();
  }
});

test("v4 endpoint-state payloads backfill provider archives and normalized rows before relational identity migration", async () => {
  const { storage, database } = createSqliteStorage();
  database.exec(DURABLE_OBJECT_SQL_SCHEMA);
  database.exec(EVENT_RUNTIME_SQL_SCHEMA);
  database.exec("ALTER TABLE event_matches ADD COLUMN predicted_time INTEGER");
  database.exec("ALTER TABLE event_matches ADD COLUMN post_result_time INTEGER");
  database.exec("ALTER TABLE event_matches ADD COLUMN winning_alliance TEXT");
  database.exec("ALTER TABLE event_matches ADD COLUMN red_score INTEGER");
  database.exec("ALTER TABLE event_matches ADD COLUMN blue_score INTEGER");
  database.exec("ALTER TABLE event_metadata DROP COLUMN record_json");
  database.exec("ALTER TABLE event_matches DROP COLUMN record_json");
  database.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(4, 1);

  const match = {
    key: "2026rikin_qm1", comp_level: "qm", set_number: 1, match_number: 1,
    time: 1_800_000_000,
    alliances: {
      red: { score: 100, team_keys: ["frc123"], surrogate_team_keys: [], dq_team_keys: [] },
      blue: { score: 90, team_keys: ["frc456"], surrogate_team_keys: [], dq_team_keys: [] },
    },
    score_breakdown: { red: { autoPoints: 20 }, blue: { autoPoints: 15 } },
    videos: [],
  };
  const state = endpointState("/event/2026rikin/matches", [match], 7, 3);
  state.lastWebhookAt = 1_800_000_090_000;
  const storageKey = "endpoint:/event/2026rikin/matches";
  database.prepare("INSERT INTO provider_resources(resource_id, storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "legacy-event-resource", storageKey, "tba", "matches", "2026rikin", 2026,
    "available", '"7"', state.lastFetchedAt, null, 7, 3, state.lastFetchedAt, JSON.stringify(state),
  );

  const store = new SqliteRuntimeStore(storage, "event");
  store.initialize();
  const columns = database.prepare("PRAGMA table_info(provider_resources)").all().map((row) => row.name);
  assert.equal(columns.includes("payload_json"), false);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM provider_representations").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_provider_responses").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM event_matches").get().count, 1);
  const restored = await store.get(storageKey);
  assert.equal(restored.lastAttemptAt, state.lastAttemptAt);
  assert.equal(restored.lastWebhookAt, state.lastWebhookAt);
  assert.equal(restored.data[0].key, "2026rikin_qm1");
  assert.equal(restored.data[0].alliances.red.score, 100);
  assert.deepEqual(restored.providerData, [match]);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  database.close();
});
