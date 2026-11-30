import type { D1DatabaseLike, RuntimeEnvironment } from "./cloudflare.ts";
import { D1RecordStore, type D1RecordStorage } from "./d1-record-store.ts";
import { TBAApiClient } from "../../../../packages/providers/tba/src/client.ts";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";
const MAX_LIST_LIMIT = 1000;

function needsPreviousRecord(key: string): boolean {
  return /^discovery\/teams\/\d{4}\.json$/.test(key) ||
    /^discovery\/events\/\d{4}\.json$/.test(key) ||
    /^admin\/coverage-audits\/\d{4}\.json$/.test(key);
}

/** System-wide TBA discovery and catalog owner; entity-scoped canonical state remains runtime-owned. */
export class DiscoveryService {
  private readonly storage: D1RecordStorage;
  private readonly api: TBAApiClient | null;
  constructor(db: D1DatabaseLike | D1RecordStorage, env?: RuntimeEnvironment) {
    this.storage = "prepare" in db ? new D1RecordStore(db) : db;
    this.api = env?.TBA_API_KEY
      ? new TBAApiClient({ apiKey: env.TBA_API_KEY, ...(env.fetcher ? { fetch: env.fetcher } : {}) })
      : null;
  }

  private async deleteKey(key: string): Promise<void> {
    await this.storage.delete(key);
  }

  private async deletePrefix(prefix: string): Promise<void> {
    let cursor: string | undefined;
    for (;;) {
      const entries = await this.storage.list<string>({
        prefix: prefix,
        ...(cursor ? { startAfter: cursor } : {}),
        limit: 1000,
      });
      const keys = [...entries.keys()¶»§q«^