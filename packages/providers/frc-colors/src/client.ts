/** Stateless, named FRC Colors v1 provider operations. */
export interface FRCColorsApiClientOptions {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  logger?: (entry: ProviderRequestLog) => void;
}
interface ProviderRequestLog {
  provider: string; operation: string; resource: string; status: number | null;
  duration_ms: number; conditional: boolean;
  result: "modified" | "not-modified" | "http-error" | "network-error"; error?: string;
}
function segment(value: string): string {
  if (!value.length || value.trim() !== value) throw new Error("FRC Colors path parameters must be non-empty and have no surrounding whitespace");
  return encodeURIComponent(value);
}
export class FRCColorsApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly logger: NonNullable<FRCColorsApiClientOptions["logger"]>;
  constructor(options: FRCColorsApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://api.frc-colors.com/v1").replace(/\\/+$/, "");
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.logger = options.logger ?? ((entry) => {
      const write = entry.result === "network-error" || entry.result === "http-error" ? console.warn : console.info;
      write("[provider]", JSON.stringify(entry));
    });
  }
  private async execute(operation: string, resource: string, path: string, etag?: string | null): Promise<Response> {
    const headers = new Headers();
    if (etag) headers.set("If-None-Match", etag);
    const started = Date.now();
    try {
      const response = await this.fetchImpl(this.baseUrl + path, { headers, cache: "no-store" });
      const result = response.status === 304 ? "not-modified" : response.ok ? "modified" : "http-error";
      this.logger({ provider: "frc-colors", operation, resource, status: response.status,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result });
      return response;
    } catch (error) {
      this.logger({ provider: "frc-colors", operation, resource, status: null,
        duration_ms: Date.now() - started, conditional: Boolean(etag), result: "network-error",
        error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  static teamPath(teamNumber: number) {
    if (!Number.isSafeInteger(teamNumber) || teamNumber < 1) throw new Error("Invalid FRC team number");
    return "/team/" + teamNumber;
  }
  static eventPath(eventCode: string) { return "/event/" + segment(eventCode); }
  getTeam(teamNumber: number, etag?: string | null) {
    return this.execute("getTeam", String(teamNumber), FRCColorsApiClient.teamPath(teamNumber), etag);
  }
  getEvent(eventCode: string, etag?: string | null) {
    return this.execute("getEvent", eventCode, FRCColorsApiClient.eventPath(eventCode), etag);
  }
}
