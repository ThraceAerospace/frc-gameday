/**
 * TBA v3 provider operations.
 *
 * Named operations own route construction, conditional request headers, and
 * provider observability. Responses remain raw so the runtime owns durable
 * response/ETag state and interpretation (including 304).
 */
import type { operations, paths } from "./generated.js";

/** Operation IDs defined by the generated TBA OpenAPI document. */
export type TBAOperation = keyof operations;

/** OpenAPI parameter definitions for a particular TBA operation. */
export type TBAOperationParameters<Operation extends TBAOperation> =
  operations[Operation]["parameters"];

/** Path parameters for a particular TBA operation. */
export type TBAOperationPathParameters<Operation extends TBAOperation> =
  NonNullable<TBAOperationParameters<Operation>["path"]>;

/** Response definitions for a particular TBA operation. */
export type TBAOperationResponses<Operation extends TBAOperation> =
  operations[Operation]["responses"];

/**
 * The generated path and HTTP method associated with an operation ID.
 *
 * This is a type-only reverse lookup over OpenAPI's paths interface. It
 * intentionally does not create runtime route metadata.
 */
export type TBAOperationRoute<Operation extends TBAOperation> = {
  [Path in keyof paths]: {
    [Method in keyof paths[Path]]: paths[Path][Method] extends operations[Operation]
      ? { path: Path; method: Method }
      : never;
  }[keyof paths[Path]];
}[keyof paths];

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2)
    ? true
    : false;
type Assert<Condition extends true> = Condition;

// Keep the handwritten adapters tied to the exact generated route/method.
// These assertions catch upstream operation renames, route changes, and verb
// changes during type-checking without making the generated spec the runtime
// implementation of the FieldView-facing client.
type _GetEventRoute = Assert<
  Equal<TBAOperationRoute<"getEvent">, { path: "/event/{event_key}"; method: "get" }>
>;
type _GetEventTeamsRoute = Assert<
  Equal<TBAOperationRoute<"getEventTeams">, { path: "/event/{event_key}/teams"; method: "get" }>
>;
type _GetEventTeamStatusesRoute = Assert<
  Equal<TBAOperationRoute<"getEventTeamsStatuses">, { path: "/event/{event_key}/teams/statuses"; method: "get" }>
>;
type _GetEventMatchesRoute = Assert<
  Equal<TBAOperationRoute<"getEventMatches">, { path: "/event/{event_key}/matches"; method: "get" }>
>;
type _GetEventAlliancesRoute = Assert<
  Equal<TBAOperationRoute<"getEventAlliances">, { path: "/event/{event_key}/alliances"; method: "get" }>
>;
type _GetEventOPRsRoute = Assert<
  Equal<TBAOperationRoute<"getEventOPRs">, { path: "/event/{event_key}/oprs"; method: "get" }>
>;
type _GetEventPredictionsRoute = Assert<
  Equal<TBAOperationRoute<"getEventPredictions">, { path: "/event/{event_key}/predictions"; method: "get" }>
>;
type _GetEventRankingsRoute = Assert<
  Equal<TBAOperationRoute<"getEventRankings">, { path: "/event/{event_key}/rankings"; method: "get" }>
>;
type _GetEventAwardsRoute = Assert<
  Equal<TBAOperationRoute<"getEventAwards">, { path: "/event/{event_key}/awards"; method: "get" }>
>;
type _GetEventMediaRoute = Assert<
  Equal<TBAOperationRoute<"getEventMedia">, { path: "/event/{event_key}/media"; method: "get" }>
>;
type _GetEventDistrictPointsRoute = Assert<
  Equal<TBAOperationRoute<"getEventDistrictPoints">, { path: "/event/{event_key}/district_points"; method: "get" }>
>;
type _GetEventAdvancementPointsRoute = Assert<
  Equal<TBAOperationRoute<"getEventAdvancementPoints">, { path: "/event/{event_key}/advancement_points"; method: "get" }>
>;
type _GetTeamRoute = Assert<
  Equal<TBAOperationRoute<"getTeam">, { path: "/team/{team_key}"; method: "get" }>
>;
type _GetTeamDistrictsRoute = Assert<
  Equal<TBAOperationRoute<"getTeamDistricts">, { path: "/team/{team_key}/districts"; method: "get" }>
>;
type _GetTeamEventsByYearRoute = Assert<
  Equal<TBAOperationRoute<"getTeamEventsByYear">, { path: "/team/{team_key}/events/{year}"; method: "get" }>
>;
type _GetTeamMediaByYearRoute = Assert<
  Equal<TBAOperationRoute<"getTeamMediaByYear">, { path: "/team/{team_key}/media/{year}"; method: "get" }>
>;
type _GetStatusRoute = Assert<
  Equal<TBAOperationRoute<"getStatus">, { path: "/status"; method: "get" }>
>;
type _GetEventsByYearRoute = Assert<
  Equal<TBAOperationRoute<"getEventsByYear">, { path: "/events/{year}"; method: "get" }>
>;
type _GetTeamsByYearKeysRoute = Assert<
  Equal<TBAOperationRoute<"getTeamsByYearKeys">, { path: "/teams/{year}/{page_num}/keys"; method: "get" }>
>;

export interface TBAApiClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  logger?: (entry: ProviderRequestLog) => void;
}
export interface ProviderRequestLog {
  provider: string;
  operation: string;
  resource: string;
  status: number | null;
  duration_ms: number;
  conditional: boolean;
  result: "modified" | "not-modified" | "http-error" | "network-error";
  error?: string;
}
type ProviderLogger = (entry: ProviderRequestLog) => void;

function segment(value: string): string {
  if (!value.length || value.trim() !== value) throw new Error("TBA path parameters must be non-empty and have no surrounding whitespace");
  return encodeURIComponent(value);
}

export class TBAApiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly logger: ProviderLogger;

  constructor(options: TBAApiClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://www.thebluealliance.com/api/v3").replace(/\\/+$/, "");
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.logger = options.logger ?? ((entry) => {
      const write = entry.result === "network-error" || entry.result === "http-error" ? console.warn : console.info;
      write("[provider]", JSON.stringify(entry));
    });
  }

  private async execute<Operation extends TBAOperation>(
    operation: Operation,
    resource: string,
    path: string,
    etag?: string | null,
  ): Promise<Response> {
    const headers = new Headers({ "X-TBA-Auth-Key": this.apiKey });
    if (etag) headers.set("If-None-Match", etag);
    const started = Date.now();
    let response: Response | undefined;
    try {
      response = await this.fetchImpl(this.baseUrl + path, { headers, cache: "no-store" });
      const result = response.status === 304 ? "not-modified" : response.ok ? "modified" : "http-error";
      this.logger({ provider: "tba", operation, resource, status: response.status,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result });
      return response;
    } catch (error) {
      this.logger({ provider: "tba", operation, resource, status: null,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result: "network-error",
        error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  // Path identities remain available during Alpha 4 so existing durable
  // endpoint keys do not change. Route construction lives here, not in a
  // separately maintained endpoint registry.
  static eventPath(key: TBAOperationPathParameters<"getEvent">["event_key"]) { return "/event/" + segment(key); }
  static eventTeamsPath(key: TBAOperationPathParameters<"getEventTeams">["event_key"]) { return this.eventPath(key) + "/teams"; }
  static eventTeamStatusesPath(key: TBAOperationPathParameters<"getEventTeamsStatuses">["event_key"]) { return this.eventPath(key) + "/teams/statuses"; }
  static eventMatchesPath(key: TBAOperationPathParameters<"getEventMatches">["event_key"]) { return this.eventPath(key) + "/matches"; }
  static eventAlliancesPath(key: TBAOperationPathParameters<"getEventAlliances">["event_key"]) { return this.eventPath(key) + "/alliances"; }
  static eventOPRsPath(key: TBAOperationPathParameters<"getEventOPRs">["event_key"]) { return this.eventPath(key) + "/oprs"; }
  static eventPredictionsPath(key: TBAOperationPathParameters<"getEventPredictions">["event_key"]) { return this.eventPath(key) + "/predictions"; }
  static eventRankingsPath(key: TBAOperationPathParameters<"getEventRankings">["event_key"]) { return this.eventPath(key) + "/rankings"; }
  static eventAwardsPath(key: TBAOperationPathParameters<"getEventAwards">["event_key"]) { return this.eventPath(key) + "/awards"; }
  static eventMediaPath(key: TBAOperationPathParameters<"getEventMedia">["event_key"]) { return this.eventPath(key) + "/media"; }
  static eventDistrictPointsPath(key: TBAOperationPathParameters<"getEventDistrictPoints">["event_key"]) { return this.eventPath(key) + "/district_points"; }
  static eventAdvancementPointsPath(key: TBAOperationPathParameters<"getEventAdvancementPoints">["event_key"]) { return this.eventPath(key) + "/advancement_points"; }
  static teamPath(key: TBAOperationPathParameters<"getTeam">["team_key"]) { return "/team/" + segment(key); }
  static teamDistrictsPath(key: TBAOperationPathParameters<"getTeamDistricts">["team_key"]) { return this.teamPath(key) + "/districts"; }
  static teamEventsPath(
    key: TBAOperationPathParameters<"getTeamEventsByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamEventsByYear">["year"],
  ) { return this.teamPath(key) + "/events/" + year; }
  static teamMediaPath(
    key: TBAOperationPathParameters<"getTeamMediaByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamMediaByYear">["year"],
  ) { return this.teamPath(key) + "/media/" + year; }
  static statusPath() { return "/status"; }
  static eventsPath(year: TBAOperationPathParameters<"getEventsByYear">["year"]) { return "/events/" + year; }
  static teamsByYearPageKeysPath(
    year: TBAOperationPathParameters<"getTeamsByYearKeys">["year"],
    page: TBAOperationPathParameters<"getTeamsByYearKeys">["page_num"],
  ) { return "/teams/" + year + "/" + page + "/keys"; }

  getEvent(key: TBAOperationPathParameters<"getEvent">["event_key"], etag?: string | null) { return this.execute("getEvent", key, TBAApiClient.eventPath(key), etag); }
  getEventTeams(key: TBAOperationPathParameters<"getEventTeams">["event_key"], etag?: string | null) { return this.execute("getEventTeams", key, TBAApiClient.eventTeamsPath(key), etag); }
  getEventTeamStatuses(key: TBAOperationPathParameters<"getEventTeamsStatuses">["event_key"], etag?: string | null) { return this.execute("getEventTeamsStatuses", key, TBAApiClient.eventTeamStatusesPath(key), etag); }
  getEventMatches(key: TBAOperationPathParameters<"getEventMatches">["event_key"], etag?: string | null) { return this.execute("getEventMatches", key, TBAApiClient.eventMatchesPath(key), etag); }
  getEventAlliances(key: TBAOperationPathParameters<"getEventAlliances">["event_key"], etag?: string | null) { return this.execute("getEventAlliances", key, TBAApiClient.eventAlliancesPath(key), etag); }
  getEventOPRs(key: TBAOperationPathParameters<"getEventOPRs">["event_key"], etag?: string | null) { return this.execute("getEventOPRs", key, TBAApiClient.eventOPRsPath(key), etag); }
  getEventPredictions(key: TBAOperationPathParameters<"getEventPredictions">["event_key"], etag?: string | null) { return this.execute("getEventPredictions", key, TBAApiClient.eventPredictionsPath(key), etag); }
  getEventRankings(key: TBAOperationPathParameters<"getEventRankings">["event_key"], etag?: string | null) { return this.execute("getEventRankings", key, TBAApiClient.eventRankingsPath(key), etag); }
  getEventAwards(key: TBAOperationPathParameters<"getEventAwards">["event_key"], etag?: string | null) { return this.execute("getEventAwards", key, TBAApiClient.eventAwardsPath(key), etag); }
  getEventMedia(key: TBAOperationPathParameters<"getEventMedia">["event_key"], etag?: string | null) { return this.execute("getEventMedia", key, TBAApiClient.eventMediaPath(key), etag); }
  getEventDistrictPoints(key: TBAOperationPathParameters<"getEventDistrictPoints">["event_key"], etag?: string | null) { return this.execute("getEventDistrictPoints", key, TBAApiClient.eventDistrictPointsPath(key), etag); }
  getEventAdvancementPoints(key: TBAOperationPathParameters<"getEventAdvancementPoints">["event_key"], etag?: string | null) { return this.execute("getEventAdvancementPoints", key, TBAApiClient.eventAdvancementPointsPath(key), etag); }
  getTeam(key: TBAOperationPathParameters<"getTeam">["team_key"], etag?: string | null) { return this.execute("getTeam", key, TBAApiClient.teamPath(key), etag); }
  getTeamDistricts(key: TBAOperationPathParameters<"getTeamDistricts">["team_key"], etag?: string | null) { return this.execute("getTeamDistricts", key, TBAApiClient.teamDistrictsPath(key), etag); }
  getTeamEvents(
    key: TBAOperationPathParameters<"getTeamEventsByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamEventsByYear">["year"],
    etag?: string | null,
  ) {
    return this.execute("getTeamEventsByYear", key + "/" + year, TBAApiClient.teamEventsPath(key, year), etag);
  }
  getTeamMedia(
    key: TBAOperationPathParameters<"getTeamMediaByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamMediaByYear">["year"],
    etag?: string | null,
  ) {
    return this.execute("getTeamMediaByYear", key + "/" + year, TBAApiClient.teamMediaPath(key, year), etag);
  }
  getStatus(etag?: string | null) { return this.execute("getStatus", "status", TBAApiClient.statusPath(), etag); }
  getEvents(year: TBAOperationPathParameters<"getEventsByYear">["year"], etag?: string | null) {
    return this.execute("getEventsByYear", String(year), TBAApiClient.eventsPath(year), etag);
  }
  getTeamsByYearPageKeys(
    year: TBAOperationPathParameters<"getTeamsByYearKeys">["year"],
    page: TBAOperationPathParameters<"getTeamsByYearKeys">["page_num"],
    etag?: string | null,
  ) {
    return this.execute("getTeamsByYearKeys", year + "/" + page, TBAApiClient.teamsByYearPageKeysPath(year, page), etag);
  }
}
