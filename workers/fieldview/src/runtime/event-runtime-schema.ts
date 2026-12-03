/**
 * EventRuntime-owned relational schema.
 *
 * The runtime identity is a FIRST event code; every occurrence/domain row is
 * partitioned by season_year. Provider bodies remain upstream-faithful and
 * separate from normalized event records and derived analytics.
 */
export const EVENT_RUNTIME_SCHEMA_VERSION = 2;

export const EVENT_RUNTIME_SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS event_provider_responses (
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
CREATE INDEX IF NOT EXISTS event_provider_responses_latest_idx
  ON event_provider_responses(season_year, provider, resource_type, resource_key, response_version DESC);

CREATE TABLE IF NOT EXISTS event_provider_response_current (
  season_year INTEGER NOT NULL,
  provider TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_key TEXT NOT NULL,
  response_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, provider, resource_type, resource_key),
  FOREIGN KEY (season_year, provider, resource_type, resource_key, response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);

CREATE TABLE IF NOT EXISTS event_metadata (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  event_key TEXT NOT NULL,
  name TEXT,
  event_type TEXT,
  city TEXT,
  state_prov TEXT,
  country TEXT,
  start_date TEXT,
  end_date TEXT,
  timezone TEXT,
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  record_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_metadata_current_idx
  ON event_metadata(season_year, event_key, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS event_matches (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  comp_level TEXT NOT NULL,
  set_number INTEGER NOT NULL,
  match_number INTEGER NOT NULL,
  scheduled_time INTEGER,
  actual_time INTEGER,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  record_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_matches_lookup_idx
  ON event_matches(season_year, event_key, comp_level, set_number, match_number, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS event_teams (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  event_key TEXT NOT NULL,
  team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  record_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_teams_lookup_idx
  ON event_teams(season_year, event_key, team_key, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS event_match_participation (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  team_key TEXT NOT NULL,
  alliance_color TEXT NOT NULL CHECK (alliance_color IN ('red', 'blue')),
  station INTEGER,
  normalized_revision INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, match_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_matches(season_year, event_key, match_key, normalized_revision)
);
CREATE INDEX IF NOT EXISTS event_match_participation_team_idx
  ON event_match_participation(season_year, event_key, team_key);

CREATE TABLE IF NOT EXISTS event_analytics_publications (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  publication_kind TEXT NOT NULL,
  analytics_revision INTEGER NOT NULL CHECK (analytics_revision > 0),
  status TEXT NOT NULL,
  source_signature TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (season_year, event_key, publication_kind, analytics_revision)
);
CREATE TABLE IF NOT EXISTS event_analytics_inputs (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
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
  PRIMARY KEY (season_year, event_key, publication_kind, analytics_revision, input_kind, input_key),
  FOREIGN KEY (season_year, event_key, publication_kind, analytics_revision)
    REFERENCES event_analytics_publications(season_year, event_key, publication_kind, analytics_revision),
  FOREIGN KEY (season_year, provider, resource_type, resource_key, provider_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_analytics_inputs_source_idx
  ON event_analytics_inputs(season_year, input_kind, input_key);

CREATE TABLE IF NOT EXISTS event_state_revisions (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  event_key TEXT NOT NULL,
  state_revision INTEGER NOT NULL CHECK (state_revision > 0),
  etag TEXT NOT NULL,
  source_signature TEXT NOT NULL,
  generated_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  state_json TEXT NOT NULL,
  PRIMARY KEY (season_year, event_key, state_revision),
  UNIQUE (season_year, event_key, etag)
);
CREATE TABLE IF NOT EXISTS event_state_current (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  state_revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key),
  FOREIGN KEY (season_year, event_key, state_revision)
    REFERENCES event_state_revisions(season_year, event_key, state_revision)
);
`;
