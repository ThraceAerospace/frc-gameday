export interface StatboticsApiClientOptions {
  /** Required provider origin; supplied by STATBOTICS_API_BASE_URL. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
}

function requireProviderBaseUrl(value: string, variable: string): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) throw new Error(`Statbotics provider configuration error: STATBOTICS_API_BASE_URL is required`);
  let parsed: URL;
  try { parsed = new URL(candidate); } catch {
    throw new Error(`Statbotics provider configuration error: STATBOTICS_API_BASE_URL must be a valid absolute URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Statbotics provider configuration error: STATBOTICS_API_BASE_URL must use http or https`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`Statbotics provider configuration error: STATBOTICS_API_BASE_URL must not contain credentials, query, or fragment`);
  }
  return candidate.replace(/\\/+$/, "");
}

/** Stateless Statbotics v3 HTTP transport. Cache policy belongs to the runtime adapter. */
export class StatboticsApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: StatboticsApiClientOptions) {
    this.baseUrl = requireProviderBaseUrl(options.baseUrl, "STATBOTICS_API_BASE_URL");
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  request(endpoint: string, init: RequestInit = {}): Promise<Response> {
    if (!endpoint.startsWith("/") || endpoint.startsWith("//")) {
      throw new Error("Statbotics endpoint must be a provider-relative path");
    }
    return this.fetchImpl(this.baseUrl + "/v3" + endpoint, {
      ...init,
      cache: "no-store",
    });
  }
}
