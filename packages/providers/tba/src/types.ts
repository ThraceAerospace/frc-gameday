/**
 * Public TBA provider type surface.
 *
 * Generated OpenAPI declarations are the default. The only handwritten
 * response shape below is the event-predictions payload, because TBA currently
 * publishes that response as an empty object schema.
 */
export type * from "./generated.js";
export { operationPaths } from "./generated.js";

import type { components } from "./generated.js";

export type TBAEvent = components["schemas"]["Event"];
export type TBAEventSimple = components["schemas"]["Event_Simple"];
export type TBATeam = components["schemas"]["Team"];
export type TBATeamSimple = components["schemas"]["Team_Simple"];
export type TBATeamEventStatus = components["schemas"]["Team_Event_Status"];
export type TBAAward = components["schemas"]["Award"];
export type TBATeamAvatar = components["schemas"]["Media_Avatar"];
export type TBAMedia = components["schemas"]["Media"];
export type TBAMatch = components["schemas"]["Match"];
export type TBAMatchSimple = components["schemas"]["Match_Simple"];
export type TBAEliminationAlliance = components["schemas"]["Elimination_Alliance"];
export type TBADistrict = components["schemas"]["District"];
export type TBADistrictAdvancement = components["schemas"]["District_Advancement"];
export type TBADistrictAdvancementResponse = components["schemas"]["District_Advancement_Response"];
export type TBADistrictRanking = components["schemas"]["District_Ranking"];
export type TBAWebcast = components["schemas"]["Webcast"];
export type TBAEventRanking = components["schemas"]["Event_Ranking"];
export type TBAEventOPRs = components["schemas"]["Event_OPRs"];
export type TBAEventAdvancementPoints = components["schemas"]["Event_District_Points"];

/**
 * TBA's OpenAPI document currently models Event_Predictions as an empty
 * record. Keep this narrow compatibility definition until upstream describes
 * the endpoint's year-specific response. Do not use it to model derived data.
 */
export interface TBAEventAlliancePrediction {
  score: number;
  score_var: number;
  totalAutoPoints: number;
  totalAutoPoints_var: number;
  prob_energized_bonus: number;
  totalTeleopPoints: number;
  totalTeleopPoints_var: number;
  prob_supercharged_bonus: number;
  endGameTowerPoints: number;
  endGameTowerPoints_var: number;
  prob_traversal_bonus: number;
}

export interface TBAEventMatchPrediction {
  winning_alliance: TBAMatch["winning_alliance"];
  prob: number;
  red: TBAEventAlliancePrediction;
  blue: TBAEventAlliancePrediction;
}

export type TBAEventPredictions = Record<string, TBAEventMatchPrediction>;
export type TBAEventTeamStatuses = Record<string, TBATeamEventStatus | null>;
export type TBADistrictAdvancementMap = Record<string, TBADistrictAdvancement>;
