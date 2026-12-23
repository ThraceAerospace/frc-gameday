/**
 * Handwritten Statbotics response compatibility types.
 * Kept outside generated.ts because upstream OpenAPI currently omits useful
 * response schemas for these resources. Replace with generated schemas when
 * Statbotics publishes adequate definitions.
 */
export interface StatboticsRecordLine {
  wins?: number; losses?: number; ties?: number; count?: number;
  winrate?: number | null; rps?: number | null; rps_per_match?: number | null;
  rank?: number | null; num_teams?: number | null; alliance?: string | null;
  is_captain?: boolean | null;
}
export interface StatboticsTeamRecord {
  qual?: StatboticsRecordLine; elim?: StatboticsRecordLine; total?: StatboticsRecordLine;
}
export interface StatboticsEpaRanks {
  total?: { rank?: number | null; percentile?: number | null; team_count?: number | null };
  country?: { rank?: number | null; percentile?: number | null; team_count?: number | null };
  state?: { rank?: number | null; percentile?: number | null; team_count?: number | null };
  district?: { rank?: number | null; percentile?: number | null; team_count?: number | null };
}
export interface StatboticsEpaProfile {
  total_points?: number | null; unitless?: number | null; norm?: number | null;
  breakdown?: Record<string, number | null>; stats?: Record<string, number | null>;
  ranks?: StatboticsEpaRanks;
}
export interface StatboticsTeam {
  team?: number; name?: string; country?: string | null; state?: string | null;
  district?: string | null; rookie_year?: number | null; active?: boolean;
  last_active_year?: number | null;
  record?: Pick<StatboticsRecordLine, "wins" | "losses" | "ties" | "count" | "winrate">;
  norm_epa?: { current?: number | null; recent?: number | null; mean?: number | null; max?: number | null };
}
export interface StatboticsTeamYear {
  team?: number; year?: number; name?: string; country?: string | null;
  state?: string | null; district?: string | null; rookie_year?: number | null;
  epa?: StatboticsEpaProfile; record?: StatboticsTeamRecord;
  competing?: { next_event_key?: string | null; next_event_name?: string | null; next_event_week?: number | null; next_event_start_date?: string | null };
}
export interface StatboticsTeamEvent {
  team?: number; year?: number; event?: string; time?: number; team_name?: string;
  event_name?: string; country?: string | null; state?: string | null;
  district?: string | null; type?: string; week?: number; status?: string;
  first_event?: boolean; epa?: StatboticsEpaProfile; record?: StatboticsTeamRecord;
}
export interface StatboticsPrediction {
  winner?: "red" | "blue" | "tie" | null; red_win_prob?: number | null;
  red_score?: number | null; blue_score?: number | null;
  red_energized_rp?: number | null; blue_energized_rp?: number | null;
  red_supercharged_rp?: number | null; blue_supercharged_rp?: number | null;
  red_traversal_rp?: number | null; blue_traversal_rp?: number | null;
  red_rp_1?: number | null; blue_rp_1?: number | null;
  red_rp_2?: number | null; blue_rp_2?: number | null;
  red_rp_3?: number | null; blue_rp_3?: number | null;
  [key: string]: unknown;
}
export interface StatboticsMatchEPA {
  epa?: number | null; auto_epa?: number | null; teleop_epa?: number | null;
  endgame_epa?: number | null; rp_1_epa?: number | null; rp_2_epa?: number | null;
  rp_3_epa?: number | null; tiebreaker_epa?: number | null;
  [key: string]: unknown;
}
export interface StatboticsAlliance {
  team_keys?: number[]; surrogate_team_keys?: number[]; dq_team_keys?: number[];
}
export interface StatboticsMatch {
  key?: string; year?: number; event?: string; week?: number; elim?: boolean;
  comp_level?: string; set_number?: number; match_number?: number; match_name?: string;
  time?: number; predicted_time?: number | null; status?: string; video?: string | null;
  alliances?: { red?: StatboticsAlliance; blue?: StatboticsAlliance };
  pred?: StatboticsPrediction;
  result?: {
    winner?: "red" | "blue" | "tie" | null; red_score?: number | null;
    blue_score?: number | null; red_no_foul?: number | null; blue_no_foul?: number | null;
    [key: string]: unknown;
  };
  pre_epas?: Record<string, StatboticsMatchEPA>;
  epas?: Record<string, StatboticsMatchEPA>;
}
export type StatboticsMatchResult = NonNullable<StatboticsMatch["result"]>;
