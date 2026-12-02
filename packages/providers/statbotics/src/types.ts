/**
 * Provider response types not currently represented in Statbotics' upstream
 * OpenAPI schema. These provider contracts intentionally live outside the
 * generated OpenAPI file.
 */
export type FieldViewStatboticsRecordLine = {
            wins?: number;
            losses?: number;
            ties?: number;
            count?: number;
            winrate?: number | null;
            rps?: number | null;
            rps_per_match?: number | null;
            rank?: number | null;
            num_teams?: number | null;
            alliance?: string | null;
            is_captain?: boolean | null;
        };

export type FieldViewStatboticsTeamRecord = {
            qual?: FieldViewStatboticsRecordLine;
            elim?: FieldViewStatboticsRecordLine;
            total?: FieldViewStatboticsRecordLine;
        };

export type FieldViewStatboticsEpaRanks = {
            total?: {
                rank?: number | null;
                percentile?: number | null;
                team_count?: number | null;
            };
            country?: {
                rank?: number | null;
                percentile?: number | null;
                team_count?: number | null;
            };
            state?: {
                rank?: number | null;
                percentile?: number | null;
                team_count?: number | null;
            };
            district?: {
                rank?: number | null;
                percentile?: number | null;
                team_count?: number | null;
            };
        };

export type FieldViewStatboticsEpaProfile = {
            total_points?: number | null;
            unitless?: number | null;
            norm?: number | null;
            breakdown?: {
                [key: string]: number | null;
            };
            stats?: {
                [key: string]: number | null;
            };
            ranks?: FieldViewStatboticsEpaRanks;
        };

export type FieldViewStatboticsTeam = {
            team?: number;
            name?: string;
            country?: string | null;
            state?: string | null;
            district?: string | null;
            rookie_year?: number | null;
            active?: boolean;
            last_active_year?: number | null;
            record?: {
                wins?: number;
                losses?: number;
                ties?: number;
                count?: number;
                winrate?: number | null;
            };
            norm_epa?: {
                current?: number | null;
                recent?: number | null;
                mean?: number | null;
                max?: number | null;
            };
        };

export type FieldViewStatboticsTeamYear = {
            team?: number;
            year?: number;
            name?: string;
            country?: string | null;
            state?: string | null;
            district?: string | null;
            rookie_year?: number | null;
            epa?: FieldViewStatboticsEpaProfile;
            record?: FieldViewStatboticsTeamRecord;
            competing?: {
                next_event_key?: string | null;
                next_event_name?: string | null;
                next_event_week?: number | null;
                next_event_start_date?: string | null;
            };
        };

export type FieldViewStatboticsTeamEvent = {
            team?: number;
            year?: number;
            event?: string;
            time?: number;
            team_name?: string;
            event_name?: string;
            country?: string | null;
            state?: string | null;
            district?: string | null;
            type?: string;
            week?: number;
            status?: string;
            first_event?: boolean;
            epa?: FieldViewStatboticsEpaProfile;
            record?: FieldViewStatboticsTeamRecord;
        };

export type FieldViewStatboticsPrediction = {
            winner?: ("red" | "blue" | "tie") | null;
            red_win_prob?: number | null;
            red_score?: number | null;
            blue_score?: number | null;
            red_energized_rp?: number | null;
            blue_energized_rp?: number | null;
            red_supercharged_rp?: number | null;
            blue_supercharged_rp?: number | null;
            red_traversal_rp?: number | null;
            blue_traversal_rp?: number | null;
            red_rp_1?: number | null;
            blue_rp_1?: number | null;
            red_rp_2?: number | null;
            blue_rp_2?: number | null;
            red_rp_3?: number | null;
            blue_rp_3?: number | null;
        } & {
            [key: string]: unknown;
        };

export type FieldViewStatboticsMatchEPA = {
            epa?: number | null;
            auto_epa?: number | null;
            teleop_epa?: number | null;
            endgame_epa?: number | null;
            rp_1_epa?: number | null;
            rp_2_epa?: number | null;
            rp_3_epa?: number | null;
            tiebreaker_epa?: number | null;
        } & {
            [key: string]: unknown;
        };

export type FieldViewStatboticsAlliance = {
            team_keys?: number[];
            surrogate_team_keys?: number[];
            dq_team_keys?: number[];
        };

export type FieldViewStatboticsMatch = {
            key?: string;
            year?: number;
            event?: string;
            week?: number;
            elim?: boolean;
            comp_level?: string;
            set_number?: number;
            match_number?: number;
            match_name?: string;
            time?: number;
            predicted_time?: number | null;
            status?: string;
            video?: string | null;
            alliances?: {
                red?: FieldViewStatboticsAlliance;
                blue?: FieldViewStatboticsAlliance;
            };
            pred?: FieldViewStatboticsPrediction;
            result?: {
                winner?: ("red" | "blue" | "tie") | null;
                red_score?: number | null;
                blue_score?: number | null;
                red_no_foul?: number | null;
                blue_no_foul?: number | null;
            } & {
                [key: string]: unknown;
            };
            pre_epas?: {
                [key: string]: FieldViewStatboticsMatchEPA;
            };
            epas?: {
                [key: string]: FieldViewStatboticsMatchEPA;
            };
        };

export type StatboticsMatch = FieldViewStatboticsMatch;
export type StatboticsTeam = FieldViewStatboticsTeam;
export type StatboticsTeamYear = FieldViewStatboticsTeamYear;
export type StatboticsTeamEvent = FieldViewStatboticsTeamEvent;
export type StatboticsPrediction = NonNullable<StatboticsMatch["pred"]>;
/** One team's EPA record in a Statbotics match's pre- or post-match EPA map. */
export type StatboticsMatchEPA = NonNullable<NonNullable<StatboticsMatch["epas"]>[string]>;
/** Result object returned in the Statbotics match resource. */
export type StatboticsMatchResult = NonNullable<StatboticsMatch["result"]>;
/** @deprecated Prefer the resource-specific StatboticsMatchEPA name. */
export type StatboticsEPA = StatboticsMatchEPA;
export type StatboticsRecordLine = NonNullable<NonNullable<StatboticsTeamEvent["record"]>["qual"]>;
export type StatboticsTeamRecord = NonNullable<StatboticsTeamEvent["record"]>;
export type StatboticsEpaProfile = NonNullable<StatboticsTeamYear["epa"]>;
export type StatboticsMatchStatus = "loading" | "ready" | "unavailable";
