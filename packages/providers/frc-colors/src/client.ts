export interface FRCColorsApiClientOptions {
  /** Required provider base URL; supplied by FRC_COLORS_API_BASE_URL. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
}

function requireProviderBaseUrl(value: string): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) throw new Error("FRC Colors provider configuration error: FRC_COLORS_API_BASE_URL is required");
  let parsed: URL;
  try { parsed = new URL(candidate); } catch {
    throw new Error("FRC Colors provider configuration error: FRC_COLORS_API_BASE_URL must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("FRC Colors provider configuration error: FRC_COLORS_API_BASE_URL must use http or https");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("FRC Colors provider configuration error: FRC_COLORS_API_BASE_URL must not contain credentials, query, or fragment");
  }
  return candidate.replace(/\\/+$/, "");
}

/**
 * Stateless FRC Colors HTTP transport.
 *
 * Provider payloads are returned as native Responses without parsing,
 * normalization, caching, or application-level interpretation. Those
 * responsibilities belong to the runtime/domain boundary.
 */
export class FRCColorsApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: FRCColorsApiClientOptions) {
    this.baseUrl = requireProviderBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  request(endpoint: string, init: RequestInit = {}): Promise<Response> {
    if (!endpoint.startsWith("/") || endpoint.startsWith("//")) {
      throw new Error("FRC Colors endpoint must be a provider-relative path");
    }
    return this.fetchImpl(this.baseUrl + endpoint, {
      ...init,
      cache: "no-store",
    });
  }
}
