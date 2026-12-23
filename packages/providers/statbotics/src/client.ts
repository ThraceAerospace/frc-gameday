import type { operations } from "./generated.js";

/**
 * Stateless, named Statbotics v3 provider operations. Durable response state
 * and interpretation belong to the calling runtime.
 */
export interface StatboticsApiClientOptions {
  /** Required provider origin, supplied by STATBOTICS_API_BASE_URL. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  logger?: (entry: ProviderRequestLog) => void;
}
interface ProviderRequestLog {
  provider: string; operation: string; resource: string; status: number | null;
  duration_ms: number; conditional: boolean;
  result: "modified" | "not-modified" | "http-error" | "network-error"; error?: string;
}

type NonNullableQuery<T> = {
  [K in keyof T]?: Exclude<T[K], null | undefined>;
};
type StatboticsMatchesQuery =
  NonNullable<operations["read_matches_v3_matches_get"]["parameters"]["query"]>;
type StatboticsTeamEventsQuery =
  NonNullable<operations["read_team_events_v3_team_events_get"]["parameters"]["query"]>;

/** Filters are derived from the committed Statbotics OpenAPI operations. */
export type StatboticsFilters = NonNullableQuery<Omit<StatboticsMatchesQuery, "limit" | "offset">>;
export type StatboticsTeamEventFilters = NonNullableQuery<Omit<StatboticsTeamEventsQuery, "limit" | "offset">>;

function requireProviderBaseUrl(value: string): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) throw new Error("Statbotics provider configuration error: STATBOTICS_API_BASE_URL is required");
  let parsed: URL;
  try { parsed = new URL(candidate); } catch {
    throw new Error("Statbotics provider configuration error: STATBOTICS_API_BASE_URL must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Statbotics provider configuration error: STATBOTICS_API_BASE_URL must use http or https");
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Statbotics provider configuration error: STATBOTICS_API_BASE_URL must not contain credentials, query, or fragment");
  return candidate.replace(/\/+$/, "");
}
function segment(value: string): string {
  if (!value.length || value.trim() !== value) throw new Error("Statbotics path parameters must be non-empty and have no surrounding whitespace");
  return encodeURIComponent(value);
}
function collectionPath<T extends object>(path: "/matches" | "/team_events", filters: T, limit: number, offset: number): string {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid Statbotics pagination");
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) query.set(key, String(value));
  query.set("limit", String(limit)); query.set("offset", String(offset));
  return path + "?" + query.toString();
}
export class StatboticsApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly logger: NonNullable<StatboticsApiClientOptions["logger"]>;
  constructor(options: StatboticsApiClientOptions) {
    this.baseUrl = requireProviderBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.logger = options.logger ?? ((entry) => {
      const write = entry.result === "network-error" || entry.result === "http-error" ? console.warn : console.info;
      write("[provider]", JSON.stringify(entry));
    });
  }
  private async execute(operation: string, resource: string, path: string, etag?: string | null): Promise<Response> {
    const headers = new Headers();
    headers.set("User-Agent", "FieldView/Alpha4 (+https://github.com/ThraceAerospace/frc-gameday)");
    if (etag) headers.set("If-None-Match", etag);
    const started = Date.now();
    try {
      const response = await this.fetchImpl(this.baseUrl + "/v3" + path, { headers, cache: "no-store" });
      const result = response.status === 304 ? "not-modified" : response.ok ? "modified" : "http-error";
      this.logger({ provider: "statbotics", operation, resource, status: response.status,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result });
      return response;
    } catch (error) {
      this.logger({ provider: "statbotics", operation, resource, status: null,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result: "network-error",
        error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  static matchPath(key: string) { return "/match/" + segment(key); }
  static teamYearPath(team: number, year: number) { return "/team_year/" + team + "/" + year; }
  static teamEventPath(team: number, event: string) { return "/team_event/" + team + "/" + segment(event); }
  static matchesPath(filters: StatboticsFilters = {}, limit = 1000, offset = 0) { return collectionPath("/matches", filters, limit, offset); }
  static teamEventsPath(filters: StatboticsTeamEventFilters = {}, limit = 1000, offset = 0) { return collectionPath("/team_events", filters, limit, offset); }
  getMatch(key: string, etag?: string | null) { return this.execute("getMatch", key, StatboticsApiClient.matchPath(key), etag); }
  getTeamYear(team: number, year: number, etag?: string | null) { return this.execute("getTeamYear", team + "/" + year, StatboticsApiClient.teamYearPath(team, year), etag); }
  getTeamEvent(team: number, event: string, etag?: string | null) { return this.execute("getTeamEvent", team + "/" + event, StatboticsApiClient.teamEventPath(team, event), etag); }
  getMatches(filters: StatboticsFilters = {}, limit = 1000, offset = 0, etag?: string | null) {
    return this.execute("getMatches", JSON.stringify(filters), StatboticsApiClient.matchesPath(filters, limit, offset), etag);
  }
  getTeamEvents(filters: StatboticsTeamEventFilters = {}, limit = 1000, offset = 0, etag?: string | null) {
    return this.execute("getTeamEvents", JSON.stringify(filters), StatboticsApiClient.teamEventsPath(filters, limit, offset), etag);
  }
}
