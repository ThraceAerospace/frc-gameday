/**
 * Provider-owned TBA HTTP transport.
 *
 * This class owns TBA's configured base URL and authentication header, while
 * returning the native Response so the calling cache adapter can retain ETags,
 * Cache-Control metadata, 304 behavior, and the unchanged response payload.
 */
export interface TBAApiClientOptions {
  apiKey: string;
  /** Required provider base URL; supplied by TBA_API_BASE_URL. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
}

export interface TBAApiRequestOptions {
  headers?: HeadersInit;
}

function requireProviderBaseUrl(value: string): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) throw new Error("TBA provider configuration error: TBA_API_BASE_URL is required");
  let parsed: URL;
  try { parsed = new URL(candidate); } catch {
    throw new Error("TBA provider configuration error: TBA_API_BASE_URL must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("TBA provider configuration error: TBA_API_BASE_URL must use http or https");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("TBA provider configuration error: TBA_API_BASE_URL must not contain credentials, query, or fragment");
  }
  return candidate.replace(/\\/+$/, "");
}

export class TBAApiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: TBAApiClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = requireProviderBaseUrl(options.baseUrl);
    // Cloudflare's global fetch requires the global object as its receiver.
    // Preserve that receiver when storing the function for later invocation.
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  request(endpoint: string, options: TBAApiRequestOptions = {}): Promise<Response> {
    if (!endpoint.startsWith("/") || endpoint.startsWith("//")) {
      throw new Error("TBA endpoint must be a provider-relative path");
    }

    const headers = new Headers(options.headers);
    headers.set("X-TBA-Auth-Key", this.apiKey);

    return this.fetchImpl(`${this.baseUrl}${endpoint}`, {
      headers,
      cache: "no-store",
    });
  }
}
