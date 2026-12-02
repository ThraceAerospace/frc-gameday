/**
 * TBA v3 provider operations.
 *
 * Named operations own route construction, conditional request headers, and
 * provider observability. Responses remain raw so the runtime owns durable
 * response/ETag state and interpretation (including 304).
 */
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

  private async execute(operation: string, resource: string, path: string, etag?: string | null): Promise<Response> {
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
  static eventPath(key: string) { return "/event/" + segment(key); }
  static eventTeamsPath(key: string) { return this.eventPath(key) + "/teams"; }
  static eventTeamStatusesPath(key: string) { return this.eventPath(key) + "/teams/statuses"; }
  static eventMatchesPath(key: string) { return this.eventPath(key) + "/matches"; }
  static eventAlliancesPath(key: string) { return this.eventPath(key) + "/alliances"; }
  static eventOPRsPath(key: string) { return this.eventPath(key) + "/oprs"; }
  static eventPredictionsPath(key: string) { return this.eventPath(key) + "/predictions"; }
  static eventRankingsPath(key: string) { return this.eventPath(key) + "/rankings"; }
  static eventAwardsPath(key: string) { return this.eventPath(key) + "/awards"; }
  static eventMediaPath(key: string) { return this.eventPath(key) + "/media"; }
  static eventDistrictPointsPath(key: string) { return this.eventPath(key) + "/district_points"; }
  static eventAdvancementPointsPath(key: string) { return this.eventPath(key) + "/advancement_points"; }
  static teamPath(key: string) { return "/team/" + segment(key); }
  static teamDistrictsPath(key: string) { return this.teamPath(key) + "/districts"; }
  static teamEventsPath(key: string, year: number) { return this.teamPath(key) + "/events/" + year; }
  static teamMediaPath(key: string, year: number) { return this.teamPath(key) + "/media/" + year; }
  static statusPath() { return "/status"; }
  static eventsPath(year: number) { return "/events/" + year; }
  static teamsByYearPageKeysPath(year: number, page: number) { return "/teams/" + year + "/" + page + "/keys"; }

  getEvent(key: string, etag?: string | null) { return this.execute("getEvent", key, TBAApiClient.eventPath(key), etag); }
  getEventTeams(key: string, etag?: string | null) { return this.execute("getEventTeams", key, TBAApiClient.eventTeamsPath(key), etag); }
  getEventTeamStatuses(key: string, etag?: string | null) { return this.execute("getEventTeamStatuses", key, TBAApiClient.eventTeamStatusesPath(key), etag); }
  getEventMatches(key: string, etag?: string | null) { return this.execute("getEventMatches", key, TBAApiClient.eventMatchesPath(key), etag); }
  getEventAlliances(key: string, etag?: string | null) { return this.execute("getEventAlliances", key, TBAApiClient.eventAlliancesPath(key), etag); }
  getEventOPRs(key: string, etag?: string | null) { return this.execute("getEventOPRs", key, TBAApiClient.eventOPRsPath(key), etag); }
  getEventPredictions(key: string, etag?: string | null) { return this.execute("getEventPredictions", key, TBAApiClient.eventPredictionsPath(key), etag); }
  getEventRankings(key: string, etag?: string | null) { return this.execute("getEventRankings", key, TBAApiClient.eventRankingsPath(key), etag); }
  getEventAwards(key: string, etag?: string | null) { return this.execute("getEventAwards", key, TBAApiClient.eventAwardsPath(key), etag); }
  getEventMedia(key: string, etag?: string | null) { return this.execute("getEventMedia", key, TBAApiClient.eventMediaPath(key), etag); }
  getEventDistrictPoints(key: string, etag?: string | null) { return this.execute("getEventDistrictPoints", key, TBAApiClient.eventDistrictPointsPath(key), etag); }
  getEventAdvancementPoints(key: string, etag?: string | null) { return this.execute("getEventAdvancementPoints", key, TBAApiClient.eventAdvancementPointsPath(key), etag); }
  getTeam(key: string, etag?: string | null) { return this.execute("getTeam", key, TBAApiClient.teamPath(key), etag); }
  getTeamDistricts(key: string, etag?: string | null) { return this.execute("getTeamDistricts", key, TBAApiClient.teamDistrictsPath(key), etag); }
  getTeamEvents(key: string, year: number, etag?: string | null) { return this.execute("getTeamEvents", key + "/" + year, TBAApiClient.teamEventsPath(key, year), etag); }
  getTeamMedia(key: string, year: number, etag?: string | null) { return this.execute("getTeamMedia", key + "/" + year, TBAApiClient.teamMediaPath(key, year), etag); }
  getStatus(etag?: string | null) { return this.execute("getStatus", "status", TBAApiClient.statusPath(), etag); }
  getEvents(year: number, etag?: string | null) { return this.execute("getEvents", String(year), TBAApiClient.eventsPath(year), etag); }
  getTeamsByYearPageKeys(year: number, page: number, etag?: string | null) {
    return this.execute("getTeamsByYearPageKeys", year + "/" + page, TBAApiClient.teamsByYearPageKeysPath(year, page), etag);
  }
}
