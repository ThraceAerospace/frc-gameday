/**
 * TBA v3 provider operations.
 *
 * Named operations own route construction, conditional request headers, and
 * provider observability. Responses remain raw so the runtime owns durable
 * response/ETag state and interpretation (including 304).
 */
import { operationPaths, type operations, type paths } from "./generated.ts";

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
 * Assert that each handwritten adapter's operation is still the GET
 * operation assigned to its expected OpenAPI path. The generated `paths`
 * interface is the authority for this association.
 */
type Assert<Condition extends true> = Condition;
type _getEventRoute = Assert<operations["getEvent"] extends paths["/event/{event_key}"]["get"] ? true : false>;
type _getEventTeamsRoute = Assert<operations["getEventTeams"] extends paths["/event/{event_key}/teams"]["get"] ? true : false>;
type _getEventTeamsStatusesRoute = Assert<operations["getEventTeamsStatuses"] extends paths["/event/{event_key}/teams/statuses"]["get"] ? true : false>;
type _getEventMatchesRoute = Assert<operations["getEventMatches"] extends paths["/event/{event_key}/matches"]["get"] ? true : false>;
type _getEventAlliancesRoute = Assert<operations["getEventAlliances"] extends paths["/event/{event_key}/alliances"]["get"] ? true : false>;
type _getEventOPRsRoute = Assert<operations["getEventOPRs"] extends paths["/event/{event_key}/oprs"]["get"] ? true : false>;
type _getEventPredictionsRoute = Assert<operations["getEventPredictions"] extends paths["/event/{event_key}/predictions"]["get"] ? true : false>;
type _getEventRankingsRoute = Assert<operations["getEventRankings"] extends paths["/event/{event_key}/rankings"]["get"] ? true : false>;
type _getEventAwardsRoute = Assert<operations["getEventAwards"] extends paths["/event/{event_key}/awards"]["get"] ? true : false>;
type _getEventMediaRoute = Assert<operations["getEventMedia"] extends paths["/event/{event_key}/media"]["get"] ? true : false>;
type _getEventDistrictPointsRoute = Assert<operations["getEventDistrictPoints"] extends paths["/event/{event_key}/district_points"]["get"] ? true : false>;
type _getEventAdvancementPointsRoute = Assert<operations["getEventAdvancementPoints"] extends paths["/event/{event_key}/advancement_points"]["get"] ? true : false>;
type _getTeamRoute = Assert<operations["getTeam"] extends paths["/team/{team_key}"]["get"] ? true : false>;
type _getTeamDistrictsRoute = Assert<operations["getTeamDistricts"] extends paths["/team/{team_key}/districts"]["get"] ? true : false>;
type _getTeamEventsByYearRoute = Assert<operations["getTeamEventsByYear"] extends paths["/team/{team_key}/events/{year}"]["get"] ? true : false>;
type _getTeamMediaByYearRoute = Assert<operations["getTeamMediaByYear"] extends paths["/team/{team_key}/media/{year}"]["get"] ? true : false>;
type _getStatusRoute = Assert<operations["getStatus"] extends paths["/status"]["get"] ? true : false>;
type _getEventsByYearRoute = Assert<operations["getEventsByYear"] extends paths["/events/{year}"]["get"] ? true : false>;
type _getTeamsByYearKeysRoute = Assert<operations["getTeamsByYearKeys"] extends paths["/teams/{year}/{page_num}/keys"]["get"] ? true : false>;

export interface TBAApiClientOptions {
  apiKey: string;
  /** Required provider base URL, supplied by TBA_API_BASE_URL. */
  baseUrl: string;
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

function requireProviderBaseUrl(value: string): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) throw new Error("TBA provider configuration error: TBA_API_BASE_URL is required");
  let parsed: URL;
  try { parsed = new URL(candidate); } catch {
    throw new Error("TBA provider configuration error: TBA_API_BASE_URL must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("TBA provider configuration error: TBA_API_BASE_URL must use http or https");
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("TBA provider configuration error: TBA_API_BASE_URL must not contain credentials, query, or fragment");
  return candidate.replace(/\\/+$/, "");
}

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
    this.baseUrl = (options.baseUrl ?? "https://www.thebluealliance.com/api/v3").replace(/\/+$/, "");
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

  /**
   * Resolve a generated OpenAPI route template and substitute its path
   * parameters. The FieldView-facing identity helpers below remain handwritten,
   * but no longer duplicate any TBA route strings.
   */
  private static routePath<Operation extends TBAOperation>(
    operation: Operation,
    parameters: Record<string, string | number>,
  ): string {
    const route = operationPaths[operation];
    let path: string = route.path;
    for (const [name, value] of Object.entries(parameters)) {
      path = path.replace(`{${name}}`, segment(String(value)));
    }
    if (/\{[^}]+\}/.test(path)) {
      throw new Error(`Missing path parameter for TBA operation ${operation}: ${path}`);
    }
    return path;
  }

  // These helpers intentionally preserve FieldView's established resource
  // identities while taking every URL template from generated OpenAPI data.
  static eventPath(key: TBAOperationPathParameters<"getEvent">["event_key"]) {
    return this.routePath("getEvent", { event_key: key });
  }
  static eventTeamsPath(key: TBAOperationPathParameters<"getEventTeams">["event_key"]) {
    return this.routePath("getEventTeams", { event_key: key });
  }
  static eventTeamStatusesPath(key: TBAOperationPathParameters<"getEventTeamsStatuses">["event_key"]) {
    return this.routePath("getEventTeamsStatuses", { event_key: key });
  }
  static eventMatchesPath(key: TBAOperationPathParameters<"getEventMatches">["event_key"]) {
    return this.routePath("getEventMatches", { event_key: key });
  }
  static eventAlliancesPath(key: TBAOperationPathParameters<"getEventAlliances">["event_key"]) {
    return this.routePath("getEventAlliances", { event_key: key });
  }
  static eventOPRsPath(key: TBAOperationPathParameters<"getEventOPRs">["event_key"]) {
    return this.routePath("getEventOPRs", { event_key: key });
  }
  static eventPredictionsPath(key: TBAOperationPathParameters<"getEventPredictions">["event_key"]) {
    return this.routePath("getEventPredictions", { event_key: key });
  }
  static eventRankingsPath(key: TBAOperationPathParameters<"getEventRankings">["event_key"]) {
    return this.routePath("getEventRankings", { event_key: key });
  }
  static eventAwardsPath(key: TBAOperationPathParameters<"getEventAwards">["event_key"]) {
    return this.routePath("getEventAwards", { event_key: key });
  }
  static eventMediaPath(key: TBAOperationPathParameters<"getEventMedia">["event_key"]) {
    return this.routePath("getEventMedia", { event_key: key });
  }
  static eventDistrictPointsPath(key: TBAOperationPathParameters<"getEventDistrictPoints">["event_key"]) {
    return this.routePath("getEventDistrictPoints", { event_key: key });
  }
  static eventAdvancementPointsPath(key: TBAOperationPathParameters<"getEventAdvancementPoints">["event_key"]) {
    return this.routePath("getEventAdvancementPoints", { event_key: key });
  }
  static teamPath(key: TBAOperationPathParameters<"getTeam">["team_key"]) {
    return this.routePath("getTeam", { team_key: key });
  }
  static teamDistrictsPath(key: TBAOperationPathParameters<"getTeamDistricts">["team_key"]) {
    return this.routePath("getTeamDistricts", { team_key: key });
  }
  static teamEventsPath(
    key: TBAOperationPathParameters<"getTeamEventsByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamEventsByYear">["year"],
  ) {
    return this.routePath("getTeamEventsByYear", { team_key: key, year });
  }
  static teamMediaPath(
    key: TBAOperationPathParameters<"getTeamMediaByYear">["team_key"],
    year: TBAOperationPathParameters<"getTeamMediaByYear">["year"],
  ) {
    return this.routePath("getTeamMediaByYear", { team_key: key, year });
  }
  static statusPath() {
    return this.routePath("getStatus", {});
  }
  static eventsPath(year: TBAOperationPathParameters<"getEventsByYear">["year"]) {
    return this.routePath("getEventsByYear", { year });
  }
  static teamsByYearPageKeysPath(
    year: TBAOperationPathParameters<"getTeamsByYearKeys">["year"],
    page: TBAOperationPathParameters<"getTeamsByYearKeys">["page_num"],
  ) {
    return this.routePath("getTeamsByYearKeys", { year, page_num: page });
  }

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
