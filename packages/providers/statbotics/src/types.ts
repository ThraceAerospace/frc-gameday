export type * from "./generated.js";
export type * from "./compatibility.js";

/**
 * Provider-facing aliases for resource responses whose upstream OpenAPI
 * schemas are currently incomplete. These are handwritten compatibility
 * types in compatibility.ts, never generated.ts.
 */
export type StatboticsMatchResponse = import("./compatibility.js").StatboticsMatch;
export type StatboticsTeamResponse = import("./compatibility.js").StatboticsTeam;
export type StatboticsTeamYearResponse = import("./compatibility.js").StatboticsTeamYear;
export type StatboticsTeamEventResponse = import("./compatibility.js").StatboticsTeamEvent;
export type StatboticsEPA = import("./compatibility.js").StatboticsMatchEPA;
