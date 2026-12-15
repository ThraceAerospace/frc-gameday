/**
 * EventRuntime-owned relational schema.
 *
 * EventRuntime is the high-resolution evidence layer: event-scoped provider
 * bodies, canonical matches, and match-by-match EPA observations live here.
 * TeamRuntime consumes compact/versioned results rather than owning copies of
 * these match observations. The runtime identity is a FIRST event code; every
 * occurrence/domain row is partitioned by season_year.
 */
export const EVENT_RUNTIME_SCHEMA_VERSION = 6;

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
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_teams_team_idx
  ON event_teams(season_year, team_key, event_key, normalized_revision DESC);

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
CREATE TABLE IF NOT EXISTS event_match_alliances (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  alliance_color TEXT NOT NULL CHECK (alliance_color IN ('red', 'blue')),
  score INTEGER,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision, alliance_color),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_matches(season_year, event_key, match_key, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_match_alliance_teams (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  alliance_color TEXT NOT NULL CHECK (alliance_color IN ('red', 'blue')),
  team_key TEXT NOT NULL,
  team_order INTEGER NOT NULL,
  is_surrogate INTEGER NOT NULL DEFAULT 0,
  is_dq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision, alliance_color, team_key),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_matches(season_year, event_key, match_key, normalized_revision)
);
CREATE INDEX IF NOT EXISTS event_match_alliance_teams_team_idx
  ON event_match_alliance_teams(season_year, team_key, event_key, match_key);

CREATE TABLE IF NOT EXISTS event_match_score_breakdowns (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  alliance_color TEXT NOT NULL CHECK (alliance_color IN ('red', 'blue')),
  metric_key TEXT NOT NULL,
  numeric_value REAL,
  text_value TEXT,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision, alliance_color, metric_key),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_matches(season_year, event_key, match_key, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_match_videos (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  video_type TEXT NOT NULL,
  video_key TEXT NOT NULL,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision, video_type, video_key),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_matches(season_year, event_key, match_key, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_statbotics_matches (
  season_year INTEGER NOT NULL CHECK (season_year BETWEEN 1992 AND 2200),
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  comp_level TEXT,
  set_number INTEGER,
  match_number INTEGER,
  match_time INTEGER,
  predicted_time INTEGER,
  status TEXT,
  winning_alliance TEXT,
  red_score REAL,
  blue_score REAL,
  normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0),
  source_provider TEXT NOT NULL,
  source_resource_type TEXT NOT NULL,
  source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_statbotics_matches_lookup_idx
  ON event_statbotics_matches(season_year, event_key, comp_level, set_number, match_number, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS event_match_statbotics_team_epa (
  season_year INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  match_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  team_number INTEGER NOT NULL,
  pre_epa REAL,
  pre_auto_epa REAL,
  pre_teleop_epa REAL,
  pre_endgame_epa REAL,
  post_epa REAL,
  post_auto_epa REAL,
  post_teleop_epa REAL,
  post_endgame_epa REAL,
  PRIMARY KEY (season_year, event_key, match_key, normalized_revision, team_number),
  FOREIGN KEY (season_year, event_key, match_key, normalized_revision)
    REFERENCES event_statbotics_matches(season_year, event_key, match_key, normalized_revision)
);


CREATE TABLE IF NOT EXISTS event_team_statuses (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL,
  alliance_status_str TEXT, playoff_status_str TEXT, overall_status_str TEXT,
  next_match_key TEXT, last_match_key TEXT, pit_location TEXT,
  qual_num_teams INTEGER, qual_status TEXT, qual_rank INTEGER, qual_matches_played INTEGER,
  qual_average REAL, qual_dq INTEGER, qual_record_wins INTEGER, qual_record_losses INTEGER, qual_record_ties INTEGER,
  alliance_name TEXT, alliance_number INTEGER, alliance_pick INTEGER, alliance_backup_in TEXT, alliance_backup_out TEXT,
  playoff_type TEXT, playoff_level TEXT, playoff_status TEXT, playoff_average REAL,
  playoff_round_robin_rank INTEGER, playoff_advanced_to_round_robin_finals INTEGER, playoff_double_elim_round TEXT,
  playoff_record_wins INTEGER, playoff_record_losses INTEGER, playoff_record_ties INTEGER,
  playoff_current_level_wins INTEGER, playoff_current_level_losses INTEGER, playoff_current_level_ties INTEGER,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE INDEX IF NOT EXISTS event_team_statuses_lookup_idx
  ON event_team_statuses(season_year, event_key, team_key, normalized_revision DESC);

CREATE TABLE IF NOT EXISTS event_team_status_sort_orders (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, sort_order INTEGER NOT NULL, numeric_value REAL NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision, sort_order),
  FOREIGN KEY (season_year, event_key, team_key, normalized_revision)
    REFERENCES event_team_statuses(season_year, event_key, team_key, normalized_revision)
);
CREATE TABLE IF NOT EXISTS event_team_status_sort_order_info (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, sort_order INTEGER NOT NULL, name TEXT, precision INTEGER,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision, sort_order),
  FOREIGN KEY (season_year, event_key, team_key, normalized_revision)
    REFERENCES event_team_statuses(season_year, event_key, team_key, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_opr_metrics (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, opr REAL, dpr REAL, ccwm REAL,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);

CREATE TABLE IF NOT EXISTS event_playoff_alliances (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, alliance_number INTEGER NOT NULL,
  alliance_order INTEGER NOT NULL, normalized_revision INTEGER NOT NULL,
  name TEXT, backup_in TEXT, backup_out TEXT, playoff_average REAL, playoff_type TEXT, level TEXT,
  status TEXT, advanced_to_round_robin_finals INTEGER, double_elim_round TEXT, round_robin_rank INTEGER,
  record_wins INTEGER, record_losses INTEGER, record_ties INTEGER,
  current_level_wins INTEGER, current_level_losses INTEGER, current_level_ties INTEGER,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, alliance_number, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE TABLE IF NOT EXISTS event_playoff_alliance_teams (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, alliance_number INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL, list_kind TEXT NOT NULL, team_order INTEGER NOT NULL, team_key TEXT NOT NULL,
  PRIMARY KEY (season_year, event_key, alliance_number, normalized_revision, list_kind, team_order),
  FOREIGN KEY (season_year, event_key, alliance_number, normalized_revision)
    REFERENCES event_playoff_alliances(season_year, event_key, alliance_number, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_rankings (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, rank INTEGER NOT NULL, matches_played INTEGER NOT NULL,
  qual_average REAL, dq INTEGER NOT NULL, record_wins INTEGER, record_losses INTEGER, record_ties INTEGER,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE TABLE IF NOT EXISTS event_ranking_sort_orders (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, sort_order INTEGER NOT NULL, numeric_value REAL NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision, sort_order),
  FOREIGN KEY (season_year, event_key, team_key, normalized_revision)
    REFERENCES event_rankings(season_year, event_key, team_key, normalized_revision)
);
CREATE TABLE IF NOT EXISTS event_ranking_extra_stats (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, stat_order INTEGER NOT NULL, numeric_value REAL NOT NULL,
  PRIMARY KEY (season_year, event_key, team_key, normalized_revision, stat_order),
  FOREIGN KEY (season_year, event_key, team_key, normalized_revision)
    REFERENCES event_rankings(season_year, event_key, team_key, normalized_revision)
);
CREATE TABLE IF NOT EXISTS event_ranking_sort_order_info (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, normalized_revision INTEGER NOT NULL,
  sort_order INTEGER NOT NULL, name TEXT NOT NULL, precision INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, normalized_revision, sort_order)
);
CREATE TABLE IF NOT EXISTS event_ranking_extra_stats_info (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, normalized_revision INTEGER NOT NULL,
  stat_order INTEGER NOT NULL, name TEXT NOT NULL, precision INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, normalized_revision, stat_order)
);

CREATE TABLE IF NOT EXISTS event_awards (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, award_index INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL, name TEXT NOT NULL, award_type INTEGER NOT NULL, award_year INTEGER NOT NULL,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, award_index, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE TABLE IF NOT EXISTS event_award_recipients (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, award_index INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL, recipient_index INTEGER NOT NULL, team_key TEXT, awardee TEXT,
  PRIMARY KEY (season_year, event_key, award_index, normalized_revision, recipient_index),
  FOREIGN KEY (season_year, event_key, award_index, normalized_revision)
    REFERENCES event_awards(season_year, event_key, award_index, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_team_points (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, points_kind TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, total REAL NOT NULL, alliance_points REAL NOT NULL,
  elim_points REAL NOT NULL, award_points REAL NOT NULL, qual_points REAL NOT NULL, rookie_bonus REAL,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, points_kind, team_key, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE TABLE IF NOT EXISTS event_team_point_tiebreakers (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, points_kind TEXT NOT NULL, team_key TEXT NOT NULL,
  normalized_revision INTEGER NOT NULL, tiebreaker_key TEXT NOT NULL, ordinal INTEGER NOT NULL, numeric_value REAL NOT NULL,
  PRIMARY KEY (season_year, event_key, points_kind, team_key, normalized_revision, tiebreaker_key, ordinal),
  FOREIGN KEY (season_year, event_key, points_kind, team_key, normalized_revision)
    REFERENCES event_team_points(season_year, event_key, points_kind, team_key, normalized_revision)
);

CREATE TABLE IF NOT EXISTS event_media (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, media_index INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL, media_type TEXT NOT NULL, foreign_key TEXT NOT NULL,
  preferred INTEGER, direct_url TEXT,
  source_provider TEXT NOT NULL, source_resource_type TEXT NOT NULL, source_resource_key TEXT NOT NULL,
  source_response_version INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (season_year, event_key, media_index, normalized_revision),
  FOREIGN KEY (season_year, source_provider, source_resource_type, source_resource_key, source_response_version)
    REFERENCES event_provider_responses(season_year, provider, resource_type, resource_key, response_version)
);
CREATE TABLE IF NOT EXISTS event_media_team_keys (
  season_year INTEGER NOT NULL, event_key TEXT NOT NULL, media_index INTEGER NOT NULL,
  normalized_revision INTEGER NOT NULL, team_order INTEGER NOT NULL, team_key TEXT NOT NULL,
  PRIMARY KEY (season_year, event_key, media_index, normalized_revision, team_order),
  FOREIGN KEY (season_year, event_key, media_index, normalized_revision)
    REFERENCES event_media(season_year, event_key, media_index, normalized_revision)
);

`;
