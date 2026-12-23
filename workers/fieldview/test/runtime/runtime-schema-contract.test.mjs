import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const runtimeDir = new URL("../../src/runtime/", import.meta.url);

test("EventRuntime and TeamRuntime select separate season-scoped SQLite schemas", async () => {
  const [eventRuntime, teamRuntime, store] = await Promise.all([
    readFile(new URL("event-runtime.ts", runtimeDir), "utf8"),
    readFile(new URL("team-runtime.ts", runtimeDir), "utf8"),
    readFile(new URL("sqlite-runtime-store.ts", runtimeDir), "utf8"),
  ]);
  assert.match(eventRuntime, /new SqliteRuntimeStore\(state\.storage, "event"\)/);
  assert.match(teamRuntime, /new SqliteRuntimeStore\(state\.storage, "team"\)/);
  assert.match(store, /EVENT_RUNTIME_SQL_SCHEMA/);
  assert.match(store, /TEAM_RUNTIME_SQL_SCHEMA/);
  assert.match(store, /schemaKind === "event"/);
  assert.match(store, /schemaKind === "event" && version < 3/);
  assert.match(store, /DROP TABLE IF EXISTS event_match_participation/);
  assert.match(store, /DROP TABLE IF EXISTS event_teams/);
});

test("EventRuntime schema models event-owned records and versioned FieldView state", async () => {
  const schema = await readFile(new URL("event-runtime-schema.ts", runtimeDir), "utf8");
  for (const table of [
    "event_provider_responses",
    "event_provider_response_current",
    "event_metadata",
    "event_matches",
    "event_teams",
    "event_analytics_publications",
    "event_analytics_inputs",
    "event_state_revisions",
    "event_state_current",
  ]) assert.match(schema, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  assert.match(schema, /season_year INTEGER NOT NULL/);
  assert.match(schema, /PRIMARY KEY \(season_year, event_key\)/);
  assert.match(schema, /FOREIGN KEY \(season_year, event_key, state_revision\)/);
  assert.match(schema, /source_response_version/);
  assert.match(schema, /PRIMARY KEY \(season_year, event_key, team_key, normalized_revision\)/);
  assert.doesNotMatch(schema, /event_match_participation/);
  // Match-level evidence (including Statbotics pre/post EPA) is event-owned.
  assert.match(schema, /CREATE TABLE IF NOT EXISTS event_matches[\s\S]*?record_json TEXT NOT NULL/);
});

test("TeamRuntime schema preserves season-specific team presentation and event participation", async () => {
  const schema = await readFile(new URL("team-runtime-schema.ts", runtimeDir), "utf8");
  for (const table of [
    "team_provider_responses",
    "team_provider_response_current",
    "team_season_metadata",
    "team_season_events",
    "team_event_matches",
    "team_analytics_publications",
    "team_analytics_inputs",
    "team_state_revisions",
    "team_state_current",
  ]) assert.match(schema, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  assert.match(schema, /PRIMARY KEY \(season_year, team_key, normalized_revision\)/);
  assert.match(schema, /PRIMARY KEY \(season_year, team_key, event_key, normalized_revision\)/);
  assert.match(schema, /PRIMARY KEY \(season_year, team_key, event_key, match_key, normalized_revision\)/);
  assert.match(schema, /PRIMARY KEY \(season_year, team_key\)/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS team_identity\b/);
  // TeamRuntime keeps match participation as logical references only.
  assert.match(schema, /CREATE TABLE IF NOT EXISTS team_event_matches[\s\S]*?match_key TEXT NOT NULL[\s\S]*?source_response_version/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS team_matches\b/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS team_match_epa_observations\b/);
});
