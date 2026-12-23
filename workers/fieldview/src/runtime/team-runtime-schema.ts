/**
 * TeamRuntime-owned relational schema.
 *
 * TeamRuntime is the higher-level longitudinal layer: team/year and team/event
 * provider observations, event history, participation references, and final
 * team analytics live here. team_event_matches stores logical match references,
 * not copied match-level EPA observations or canonical match records. Team
 * presentation/identity is season-specific; the team number identifies the
 * runtime only, not a seasonless domain row.
 */
export const TEAM_RUNTIME_SCHEMA_VERSION = 6;

export const TEAM_RUNTIME_SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS team_provider_responses (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  provider TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_key TEXT NOT NULL,
  response_version INTEGER NOT NULL CHECK (response_version > 0),
  etag TEXT,
  last_modified TEXT,
  fetched_at INTEGER NOT NULL,
  http_status INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  PRIMARY KEY (season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS team_provider_responses_latest_idx
  ON team_provider_responses(season_year, provider, resource_type, resource_key, response_version DESC);

CREATE TABLE IF NOT EXISTS team_provider_response_current (
  season_year INTEGER NOT NULL,
  provider TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_key TEXT NOT NULL,
  response_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, provider, resource_type, resource_key),
  FOREIGN KEY (season_year, provider, resource_type, resource_key, response_version)
    REFERENCES team_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);

CREATE TABLE IF NOT EXISTS team_season_metadata (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  team_key TEXT NOT NULL,
  team_number INTEGER NOT NULL,
  nickname TEXT,
  name TEXT,
  city TEXT,
  state_prov TEXT,
  country TEXT,
  website TEXT,
  rookie_year INTEGER,
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  record_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES team_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS team_season_metadata_current_idx
  ON team_season_metadata(season_year, team_key, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS team_season_events (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  team_key TEXT NOT NULL,
  event_key TEXT NOT NULL,
  event_order INTEGER,
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  record_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, team_key, event_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES team_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS team_season_events_lookup_idx
  ON team_season_events(season_year, team_key, event_key, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS team_event_matches (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  team_key TEXT NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, team_key, event_key, match_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES team_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS team_event_matches_lookup_idx
  ON team_event_matches(season_year, team_key, event_key, normalized_revision DESC, match_key);

CREATE TABLE IF NOT EXISTS team_analytics_publications (
  season_year INTEGER NOT NULL,
  team_key TEXT NOT NULL,
  publication_kind TEXT NOT NULL,
  analytics_revision INTEGER NOT NULL CHECK (analytics_revision > 0),
  status TEXT NOT NULL,
  source_signature TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (season_year, team_key, publication_kind, analytics_revision)
);
CREATE TABLE IF NOT EXISTS team_analytics_inputs (
  season_year INTEGER NOT NULL,
  team_key TEXT NOT NULL,
  publication_kind TEXT NOT NULL,
  analytics_revision INTEGER NOT NULL,
  input_kind TEXT NOT NULL,
  input_key TEXT NOT NULL,
  provider TEXT,
  resource_type TEXT,
  resource_key TEXT,
  provider_response_version INTEGER,
  normalized_record_type TEXT,
  normalized_record_key TEXT,
  normalized_revision INTEGER,
  external_runtime_kind TEXT,
  external_runtime_key TEXT,
  external_revision INTEGER,
  PRIMARY KEY (season_year, team_key, publication_kind, analytics_revision, input_kind, input_key),
  FOREIGN KEY (season_year, team_key, publication_kind, analytics_revision)
    REFERENCES team_analytics_publications(season_year, team_key, publication_kind, analytics_revision),
  FOREIGN KEY (season_year, provider, resource_type, resource_key, provider_response_version)
    REFERENCES team_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS team_analytics_inputs_source_idx
  ON team_analytics_inputs(season_year, input_kind, input_key);

CREATE TABLE IF NOT EXISTS team_state_revisions (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  team_key TEXT NOT NULL,
  state_revision INTEGER NOT NULL CHECK (state_revision > 0),
  etag TEXT NOT NULL,
  source_signature TEXT NOT NULL,
  generated_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  state_json TEXT NOT NULL,
  PRIMARY KEY (season_year, team_key, state_revision),
  UNIQUE (season_year, team_key, etag)
);
CREATE TABLE IF NOT EXISTS team_state_current (
  season_year INTEGER NOT NULL,
  team_key TEXT NOT NULL,
  state_revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, team_key),
  FOREIGN KEY (season_year, team_key, state_revision)
    REFERENCES team_state_revisions(season_year, team_key, state_revision)
);
CREATE TABLE IF NOT EXISTS team_metadata (
  team_key TEXT PRIMARY KEY,
  team_number INTEGER NOT NULL,
  nickname TEXT,
  name TEXT,
  city TEXT,
  state_prov TEXT,
  country TEXT,
  website TEXT,
  rookie_year INTEGER,
  source_resource_id TEXT NOT NULL REFERENCES provider_resources(resource_id),
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS team_metadata_number_idx ON team_metadata(team_number);

`;
