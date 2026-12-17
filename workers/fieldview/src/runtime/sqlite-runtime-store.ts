import { EVENT_RUNTIME_SCHEMA_VERSION, EVENT_RUNTIME_SQL_SCHEMA } from "./event-runtime-schema.ts";
import { TEAM_RUNTIME_SCHEMA_VERSION, TEAM_RUNTIME_SQL_SCHEMA } from "./team-runtime-schema.ts";
import type {
  DurableObjectSqlLike,
  DurableObjectStorageLike,
  DurableObjectTransactionLike,
} from "./cloudflare.ts";

type RuntimeTable = "runtime_metadata" | "provider_resources" | "provider_representations" | "analytics_records";
type SqlRecord = { record_key: string; payload_json: string };
type ProviderResourceSqlRow = { resource_id: number; storage_key: string; provider: string; resource_kind: string; scope_key: string | null; season_year: number | null; status: string | null; etag: string | null; last_fetched_at: number | null; expires_at: number | null; validator_revision: number | null; content_revision: number | null; last_attempt_at: number | null; last_webhook_at: number | null };
type SqlTableCounts = { runtime_metadata: number; provider_resources: number; provider_representations: number; analytics_records: number };

/**
 * Relational schema used by per-object SQLite databases. Endpoint-state
 * envelopes are reconstructed from resource heads, provider archives, and
 * typed domain projections rather than persisted as JSON blobs.
 */
export const DURABLE_OBJECT_SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_metadata (
  record_key TEXT PRIMARY KEY,
  record_kind TEXT NOT NULL,
  scope_key TEXT,
  season_year INTEGER,
  updated_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runtime_metadata_scope_idx ON runtime_metadata(scope_key, season_year, record_kind);

CREATE TABLE IF NOT EXISTS provider_resources (
  resource_id TEXT PRIMARY KEY,
  storage_key TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  scope_key TEXT,
  season_year INTEGER,
  status TEXT,
  etag TEXT,
  last_fetched_at INTEGER,
  expires_at INTEGER,
  validator_revision INTEGER,
  content_revision INTEGER,
  updated_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS provider_resources_scope_idx ON provider_resources(scope_key, season_year, provider, resource_kind);

CREATE TABLE IF NOT EXISTS provider_representations (
  representation_id TEXT PRIMARY KEY,
  storage_key TEXT NOT NULL UNIQUE,
  resource_id TEXT NOT NULL REFERENCES provider_resources(resource_id),
  validator_revision INTEGER NOT NULL,
  retrieved_at INTEGER,
  etag TEXT,
  payload_digest TEXT,
  payload_json TEXT NOT NULL,
  UNIQUE(resource_id, validator_revision)
);
CREATE INDEX IF NOT EXISTS provider_representations_resource_idx ON provider_representations(resource_id, validator_revision DESC);

CREATE TABLE IF NOT EXISTS analytics_records (
  record_key TEXT PRIMARY KEY,
  scope_key TEXT,
  season_year INTEGER,
  publication_kind TEXT NOT NULL,
  revision INTEGER,
  updated_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS analytics_records_scope_idx ON analytics_records(scope_key, season_year, publication_kind, revision);

CREATE TABLE IF NOT EXISTS store_migrations (
  migration_id TEXT PRIMARY KEY,
  completed_at INTEGER NOT NULL,
  imported_record_count INTEGER NOT NULL
);
`;

function parsePayload(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new TypeError("Durable Object SQL records must be JSON serializable");
  return serialized;
}

function classify(key: string): RuntimeTable {
  if (key.startsWith("endpoint:")) return "provider_resources";
  if (key.startsWith("source:")) return "provider_representations";
  if (key.startsWith("analytics:") || key.startsWith("team-event-state:") ||
      key.startsWith("team-season-analytics:")) return "analytics_records";
  return "runtime_metadata";
}

function tableKeyColumn(table: RuntimeTable): string {
  switch (table) {
    case "provider_resources": return "storage_key";
    case "provider_representations": return "storage_key";
    default: return "record_key";
  }
}
function storageKeyColumn(table: RuntimeTable): string {
  return table === "provider_resources" || table === "provider_representations" ? "storage_key" : "record_key";
}

export function canonicalResourceIdentity(key: string, table: RuntimeTable): string {
  const endpoint = table === "provider_representations"
    ? key.slice("source:".length).replace(/:v\d+$/, "")
    : key.slice("endpoint:".length);
  const path = endpoint.split("?", 1)[0] ?? endpoint;
  const parts = path.split("/").filter(Boolean);
  const route = parts[0]?.toLowerCase() ?? "unknown";
  const query = new URLSearchParams(endpoint.split("?", 2)[1] ?? "");
  const isStatbotics = ["match", "matches", "team_year", "team_event", "team_events"].includes(route);
  const colorsTeam = route === "team" && /^\d+$/.test(parts[1] ?? "");
  const provider = isStatbotics ? "statbotics" : colorsTeam ? "frc-colors" : "tba";
  let scopeKind = "runtime", scopeKey = "global", season = "none", resourceKind = route;
  if (route === "event" && parts[1]) {
    scopeKind = "event"; scopeKey = parts[1]; season = parts[1].slice(0, 4);
    resourceKind = parts.slice(2).join("/") || "event";
  } else if (route === "team" && parts[1]) {
    scopeKind = "team"; scopeKey = parts[1].toLowerCase();
    season = parts.slice(2).find((part) => /^\d{4}$/.test(part)) ?? "none";
    resourceKind = parts.length === 1 ? "team-profile" : parts.slice(2).filter((part) => !/^\d{4}$/.test(part)).join("/") || "team-resource";
  } else if (isStatbotics && query.get("event")) {
    scopeKind = "event"; scopeKey = query.get("event")!; season = query.get("year") ?? scopeKey.slice(0, 4);
    resourceKind = route + (query.get("team") ? ":team=" + query.get("team") : "");
  } else if (isStatbotics && query.get("team")) {
    scopeKind = "team"; scopeKey = "frc" + query.get("team"); season = query.get("year") ?? "none";
    resourceKind = route;
  } else if (route === "team_year" && parts[1]) {
    scopeKind = "team"; scopeKey = "frc" + parts[1]; season = parts[2] ?? "none"; resourceKind = "team-year";
  } else if (route === "team_event" && parts[1]) {
    scopeKind = "team"; scopeKey = "frc" + parts[1];
    season = parts[2]?.slice(0, 4) ?? "none"; resourceKind = "team-event";
  } else if (route === "team_events" && query.get("team")) {
    scopeKind = "team"; scopeKey = "frc" + query.get("team"); season = query.get("year") ?? "none"; resourceKind = "team-events";
  } else if (isStatbotics && route === "match" && parts[1]) {
    scopeKind = "event"; scopeKey = parts[1].split("_")[0] ?? "unknown"; season = scopeKey.slice(0, 4); resourceKind = "match";
  }
  const representedScopeFilters = new Set(["limit", "offset"]);
  // Omit scope parameters only when this identity actually encodes them.
  // A standalone year filter (for example /matches?year=2026) is content-
  // affecting and must not collapse into the unfiltered collection identity.
  if (isStatbotics && query.has("event") && scopeKind === "event") {
    representedScopeFilters.add("event");
  }
  if (isStatbotics && query.has("team") && (scopeKind === "team" || scopeKind === "event")) {
    representedScopeFilters.add("team");
  }
  if (isStatbotics && query.has("year") && (scopeKind === "team" || scopeKind === "event")) {
    representedScopeFilters.add("year");
  }
  const identityFilters = [...query.entries()]
    .filter(([key]) => !representedScopeFilters.has(key))
    .sort(([leftKey, leftValue], [rightKey, rightValue]) =>
      leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue))
    .map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value))
    .join("&");
  const identity = [provider, scopeKind, scopeKey, season, resourceKind].join("|");
  // Pagination changes transport slices, not the logical provider resource.
  // Other filters (for example Statbotics elim=true/false) change its contents
  // and therefore must participate in the canonical identity.
  return identityFilters ? identity + "|filters=" + identityFilters : identity;
}

function identityFields(key: string, table: RuntimeTable, value: unknown) {
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const resource = key.startsWith("endpoint:") ? key.slice("endpoint:".length)
    : key.startsWith("source:") ? key.slice("source:".length).replace(/:v\d+$/, "") : key;
  const season = resource.match(/(?:^|[^0-9])(19\d{2}|20\d{2}|21\d{2})[a-z0-9_-]*/i)?.[1];
  const scope = resource.match(/(?:^|\/)(19\d{2}[a-z0-9_-]+|frc\d+)(?:\/|$)/i)?.[1] ?? null;
  if (table === "provider_resources") {
    const endpoint = typeof item.endpoint === "string" ? item.endpoint : resource;
    const pathname = endpoint.split("?", 1)[0] ?? endpoint;
    const parts = pathname.split("/").filter(Boolean);
    const first = parts[0]?.toLowerCase() ?? "unknown";
    const query = new URLSearchParams(endpoint.split("?", 2)[1] ?? "");
    const isStatbotics = ["match", "matches", "team_year", "team_event", "team_events"].includes(first);
    const isColorsTeam = first === "team" && /^\d+$/.test(parts[1] ?? "");
    const scopeKey = first === "event" ? parts[1]
      : first === "team" ? (isColorsTeam ? "frc" + parts[1] : parts[1])
        : query.get("event") ? query.get("event")
          : query.get("team") ? "frc" + query.get("team")
            : first === "team_year" || first === "team_event" ? "frc" + parts[1] : null;
    const pathSeasonSegments = first === "team" || first === "team_year" || first === "team_event"
      ? parts.slice(2)
      : parts;
    const scopeYear = query.get("year") ?? pathSeasonSegments.find((part) => /^\d{4}$/.test(part)) ?? season;
    return {
      provider: isStatbotics ? "statbotics" : isColorsTeam ? "frc-colors" : "tba",
      resource_kind: isStatbotics ? first : isColorsTeam ? "team-colors" : parts.slice(2).join("/") || first,
      scope_key: scopeKey ?? scope,
      season_year: scopeYear && /^\d{4}$/.test(scopeYear) ? Number(scopeYear) : null,
      status: typeof item.status === "string" ? item.status : null,
      etag: typeof item.etag === "string" ? item.etag : null,
      last_fetched_at: typeof item.lastFetchedAt === "number" ? item.lastFetchedAt : null,
      expires_at: typeof item.expiresAt === "number" ? item.expiresAt : null,
      validator_revision: typeof item.validatorRevision === "number" ? item.validatorRevision : null,
      content_revision: typeof item.revision === "number" ? item.revision : null,
      last_attempt_at: typeof item.lastAttemptAt === "number" ? item.lastAttemptAt : null,
      last_webhook_at: typeof item.lastWebhookAt === "number" ? item.lastWebhookAt : null,
    };
  }
  if (table === "provider_representations") {
    const validator = typeof item.validatorRevision === "number"
      ? item.validatorRevision : Number(key.match(/:v(\d+)$/)?.[1] ?? 0);
    return {
      resource_key: resource,
      validator_revision: validator,
      retrieved_at: typeof item.retrievedAt === "number" ? item.retrievedAt : null,
      etag: typeof item.etag === "string" ? item.etag : null,
      payload_digest: typeof item.payloadDigest === "string" ? item.payloadDigest : null,
    };
  }
  return {
    scope_key: scope,
    season_year: season ? Number(season) : null,
    publication_kind: key.split(":", 1)[0] || "runtime",
    revision: typeof item.revision === "number" ? item.revision : null,
  };
}

/**
 * SQL-backed implementation of the existing storage contract. It preserves
 * runtime call semantics while moving every durable value out of __cf_kv.
 * Provider responses, endpoint heads, analytics records, and runtime metadata
 * have separate relational tables and searchable identity columns.
 */
export type RuntimeSchemaKind = "event" | "team";

export class SqliteRuntimeStore implements DurableObjectStorageLike {
  private readonly storage: DurableObjectStorageLike;
  private readonly sqlStorage: DurableObjectSqlLike | undefined;
  private readonly schemaKind: RuntimeSchemaKind;

  constructor(storage: DurableObjectStorageLike, schemaKind: RuntimeSchemaKind = "event") {
    this.storage = storage;
    this.sqlStorage = storage.sql;
    this.schemaKind = schemaKind;
  }

  get isSqlite(): boolean { return Boolean(this.sqlStorage); }

  private addColumnIfMissing(table: string, column: string, definition: string): void {
    if (!this.sqlStorage) return;
    const columns = this.sqlStorage.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
    if (!columns.some((item) => item.name === column)) {
      this.sqlStorage.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private dropColumnIfPresent(table: string, column: string): void {
    if (!this.sqlStorage) return;
    const columns = this.sqlStorage.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
    if (columns.some((item) => item.name === column)) {
      this.sqlStorage.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  }

  private hasColumn(table: string, column: string): boolean {
    if (!this.sqlStorage) return false;
    return this.sqlStorage.exec<{ name: string }>("PRAGMA table_info(" + table + ")").toArray().some((item) => item.name === column);
  }

  private backfillProviderResources(): void {
    if (!this.sqlStorage) return;
    const rows = this.sqlStorage.exec<{ resource_id: string; storage_key: string; payload_json: string }>("SELECT resource_id, storage_key, payload_json FROM provider_resources").toArray();
    for (const row of rows) {
      let state: Record<string, unknown>;
      try { state = JSON.parse(row.payload_json) as Record<string, unknown>; }
      catch { throw new Error("Cannot migrate malformed endpoint state: " + row.storage_key); }
      const endpoint = typeof state.endpoint === "string" ? state.endpoint : row.storage_key.slice("endpoint:".length);
      const validatorRevision = typeof state.validatorRevision === "number" ? state.validatorRevision : 0;
      const retrievedAt = typeof state.lastFetchedAt === "number" ? state.lastFetchedAt : Date.now();
      const providerData = state.providerData;
      this.sqlStorage.exec("UPDATE provider_resources SET last_attempt_at = ?, last_webhook_at = ? WHERE resource_id = ?",
        typeof state.lastAttemptAt === "number" ? state.lastAttemptAt : null,
        typeof state.lastWebhookAt === "number" ? state.lastWebhookAt : null, row.resource_id);
      if (providerData !== null && providerData !== undefined && validatorRevision > 0) {
        const json = parsePayload(providerData);
        let hash = 0x811c9dc5;
        for (let index = 0; index < json.length; index += 1) { hash ^= json.charCodeAt(index); hash = Math.imul(hash, 0x01000193); }
        const digest = hash.toString(16).padStart(8, "0");
        const etag = typeof state.etag === "string" ? state.etag : null;
        this.sqlStorage.exec("INSERT OR IGNORE INTO provider_representations(representation_id, storage_key, resource_id, validator_revision, retrieved_at, etag, payload_digest, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          row.resource_id + "|v" + validatorRevision, "source:" + endpoint + ":v" + validatorRevision,
          row.resource_id, validatorRevision, retrievedAt, etag, digest,
          JSON.stringify({ endpoint, validatorRevision, retrievedAt, etag, payloadDigest: digest, data: providerData }));
      }
      const fields = identityFields(row.storage_key, "provider_resources", state) as Record<string, unknown>;
      this.writeEventDomainRows(row.storage_key, state, fields);
      this.writeTeamDomainRows(row.storage_key, state, fields);
    }
  }

  private migrateProviderResourceIds(): void {
    if (!this.sqlStorage) return;
    const sql = this.sqlStorage;
    if (!this.storage.transactionSync) throw new Error("SQLite transactionSync is required for provider-resource identity migration");
    this.storage.transactionSync(() => {
      sql.exec("DROP INDEX IF EXISTS provider_resources_scope_idx");
      sql.exec("DROP INDEX IF EXISTS provider_representations_resource_idx");
      sql.exec("DROP INDEX IF EXISTS team_metadata_number_idx");
      sql.exec("ALTER TABLE provider_representations RENAME TO provider_representations_v5");
      if (this.schemaKind === "team") sql.exec("ALTER TABLE team_metadata RENAME TO team_metadata_v5");
      sql.exec("ALTER TABLE provider_resources RENAME TO provider_resources_v5");
      sql.exec("CREATE TABLE provider_resources (resource_id INTEGER PRIMARY KEY, storage_key TEXT NOT NULL UNIQUE, provider TEXT NOT NULL, resource_kind TEXT NOT NULL, scope_key TEXT, season_year INTEGER, status TEXT, etag TEXT, last_fetched_at INTEGER, expires_at INTEGER, validator_revision INTEGER, content_revision INTEGER, last_attempt_at INTEGER, last_webhook_at INTEGER, updated_at INTEGER NOT NULL)");
      sql.exec("INSERT INTO provider_resources(storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at, updated_at) SELECT storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at, updated_at FROM provider_resources_v5 ORDER BY rowid");
      sql.exec("CREATE TABLE provider_representations (representation_id TEXT PRIMARY KEY, storage_key TEXT NOT NULL UNIQUE, resource_id INTEGER NOT NULL REFERENCES provider_resources(resource_id) ON DELETE CASCADE, validator_revision INTEGER NOT NULL, retrieved_at INTEGER, etag TEXT, payload_digest TEXT, payload_json TEXT NOT NULL, UNIQUE(resource_id, validator_revision))");
      sql.exec("INSERT INTO provider_representations(representation_id, storage_key, resource_id, validator_revision, retrieved_at, etag, payload_digest, payload_json) SELECT CAST(current.resource_id AS TEXT) || '|v' || old.validator_revision, 'source:' || substr(previous.storage_key, 10) || ':v' || old.validator_revision, current.resource_id, old.validator_revision, old.retrieved_at, old.etag, old.payload_digest, old.payload_json FROM provider_representations_v5 AS old JOIN provider_resources_v5 AS previous ON previous.resource_id = old.resource_id JOIN provider_resources AS current ON current.storage_key = previous.storage_key");
      if (this.schemaKind === "team") {
        sql.exec("CREATE TABLE team_metadata (team_key TEXT PRIMARY KEY, team_number INTEGER NOT NULL, nickname TEXT, name TEXT, city TEXT, state_prov TEXT, country TEXT, website TEXT, rookie_year INTEGER, source_resource_id INTEGER NOT NULL REFERENCES provider_resources(resource_id) ON DELETE CASCADE, normalized_revision INTEGER NOT NULL CHECK (normalized_revision > 0), updated_at INTEGER NOT NULL)");
        sql.exec("INSERT INTO team_metadata(team_key, team_number, nickname, name, city, state_prov, country, website, rookie_year, source_resource_id, normalized_revision, updated_at) SELECT old.team_key, old.team_number, old.nickname, old.name, old.city, old.state_prov, old.country, old.website, old.rookie_year, current.resource_id, old.normalized_revision, old.updated_at FROM team_metadata_v5 AS old JOIN provider_resources_v5 AS previous ON previous.resource_id = old.source_resource_id JOIN provider_resources AS current ON current.storage_key = previous.storage_key");
      }
      sql.exec("DROP TABLE provider_representations_v5");
      if (this.schemaKind === "team") sql.exec("DROP TABLE team_metadata_v5");
      sql.exec("DROP TABLE provider_resources_v5");
      sql.exec("CREATE INDEX provider_resources_scope_idx ON provider_resources(scope_key, season_year, provider, resource_kind)");
      sql.exec("CREATE INDEX provider_representations_resource_idx ON provider_representations(resource_id, validator_revision DESC)");
      if (this.schemaKind === "team") sql.exec("CREATE INDEX team_metadata_number_idx ON team_metadata(team_number)");
    });
  }

  private backfillEventDomainProjections(): void {
    if (this.schemaKind !== "event" || !this.sqlStorage) return;
    const rows = this.sqlStorage.exec<ProviderResourceSqlRow>(
      "SELECT resource_id, storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at FROM provider_resources WHERE provider = 'tba' AND resource_kind IN ('teams/statuses', 'oprs', 'alliances', 'rankings', 'awards', 'district_points', 'advancement_points', 'media', 'event', 'matches', 'teams')",
    ).toArray();
    for (const row of rows) {
      const providerData = this.providerDataForResource(row);
      if (providerData === null || providerData === undefined) continue;
      const state = {
        endpoint: row.storage_key.slice("endpoint:".length),
        providerData,
        data: providerData,
        etag: row.etag,
        lastFetchedAt: row.last_fetched_at,
        validatorRevision: row.validator_revision,
        revision: row.content_revision,
      };
      this.writeEventDomainRows(row.storage_key, state, {
        provider: row.provider,
        resource_kind: row.resource_kind,
        scope_key: row.scope_key,
        season_year: row.season_year,
      });
    }
  }

  initialize(): void {
    if (!this.sqlStorage) return;
    this.sqlStorage.exec("PRAGMA foreign_keys = ON");
    this.sqlStorage.exec(DURABLE_OBJECT_SQL_SCHEMA);
    const runtimeSchema = this.schemaKind === "event"
      ? EVENT_RUNTIME_SQL_SCHEMA
      : TEAM_RUNTIME_SQL_SCHEMA;
    const runtimeSchemaVersion = this.schemaKind === "event"
      ? EVENT_RUNTIME_SCHEMA_VERSION
      : TEAM_RUNTIME_SCHEMA_VERSION;
    const version = this.sqlStorage.exec<{ version: number }>(
      "SELECT MAX(version) AS version FROM schema_migrations",
    ).toArray()[0]?.version ?? 0;
    if (this.schemaKind === "event" && version < 3) {
      // Rebuild the v2 event_teams shape as the v3 team-key reference index.
      // The old participation table is removed because TeamRuntime now owns
      // the reciprocal team-to-match index.
      this.sqlStorage.exec("DROP TABLE IF EXISTS event_match_participation");
      this.sqlStorage.exec("DROP TABLE IF EXISTS event_teams");
    }
    this.sqlStorage.exec(runtimeSchema);
    if (this.schemaKind === "event" && version < 4) {
      this.addColumnIfMissing("event_matches", "predicted_time", "INTEGER");
      this.addColumnIfMissing("event_matches", "post_result_time", "INTEGER");
      this.addColumnIfMissing("event_matches", "winning_alliance", "TEXT");
      this.addColumnIfMissing("event_matches", "red_score", "INTEGER");
      this.addColumnIfMissing("event_matches", "blue_score", "INTEGER");
      this.dropColumnIfPresent("event_metadata", "record_json");
      this.dropColumnIfPresent("event_matches", "record_json");
    } else if (this.schemaKind === "team" && version < 4) {
      this.dropColumnIfPresent("team_season_metadata", "record_json");
      this.dropColumnIfPresent("team_season_events", "record_json");
    }
    if (version < 5) {
      this.addColumnIfMissing("provider_resources", "last_attempt_at", "INTEGER");
      this.addColumnIfMissing("provider_resources", "last_webhook_at", "INTEGER");
      if (this.hasColumn("provider_resources", "payload_json")) {
        this.backfillProviderResources();
        this.dropColumnIfPresent("provider_resources", "payload_json");
      }
    }
    if (version < 6) this.migrateProviderResourceIds();
    if (version < 7) this.backfillEventDomainProjections();
    if (version < 1) this.sqlStorage.exec(
      "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)", 1, Date.now(),
    );
    if (version < runtimeSchemaVersion) this.sqlStorage.exec(
      "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)", runtimeSchemaVersion, Date.now(),
    );
  }

  private completedMigrationImportedCount(): number | null {
    const row = this.sqlStorage?.exec<{ imported_record_count: number }>(
      "SELECT imported_record_count FROM store_migrations WHERE migration_id = ?",
      "legacy-kv-to-relational-v1",
    ).toArray()[0];
    return row ? Number(row.imported_record_count) : null;
  }

  private sqlTableCounts(): SqlTableCounts | null {
    if (!this.sqlStorage) return null;
    const count = (table: "runtime_metadata" | "provider_resources" | "provider_representations" | "analytics_records") =>
      Number(this.sqlStorage!.exec<{ count: number }>("SELECT COUNT(*) AS count FROM " + table).toArray()[0]?.count ?? 0);
    return {
      runtime_metadata: count("runtime_metadata"),
      provider_resources: count("provider_resources"),
      provider_representations: count("provider_representations"),
      analytics_records: count("analytics_records"),
    };
  }

  /**
   * Explicit, authenticated cutover operation. Ordinary reads never copy or
   * delete legacy records. Import uses insert-if-absent so concurrent SQL
   * writes always win; old keys are removed only after the marker commits.
   */
  async migrateLegacyRecords(): Promise<{ imported: number; alreadyMigrated: boolean; migrationMarker: boolean; tableCounts: SqlTableCounts | null }> {
    if (!this.sqlStorage) return { imported: 0, alreadyMigrated: true, migrationMarker: false, tableCounts: null };
    const priorImportedCount = this.completedMigrationImportedCount();
    if (priorImportedCount !== null) return { imported: priorImportedCount, alreadyMigrated: true, migrationMarker: true, tableCounts: this.sqlTableCounts() };
    let after: string | undefined;
    let imported = 0;
    const legacyKeys: string[] = [];
    for (;;) {
      const batch = await this.storage.list({ ...(after ? { startAfter: after } : {}), limit: 250 });
      if (!batch.size) break;
      const entries = [...batch.entries()];
      for (const [key, value] of entries) {
        legacyKeys.push(key);
        if (this.insertLegacyIfMissing(key, value)) imported += 1;
      }
      after = entries[entries.length - 1][0];
      if (entries.length < 250) break;
    }
    for (let offset = 0; offset < legacyKeys.length; offset += 100) {
      await Promise.all(legacyKeys.slice(offset, offset + 100).map((key) => this.storage.delete(key)));
    }
    this.sqlStorage.exec(
      "INSERT OR IGNORE INTO store_migrations(migration_id, completed_at, imported_record_count) VALUES (?, ?, ?)",
      "legacy-kv-to-relational-v1", Date.now(), imported,
    );
    return { imported, alreadyMigrated: false, migrationMarker: this.completedMigrationImportedCount() !== null, tableCounts: this.sqlTableCounts() };
  }

  private insertLegacyIfMissing(key: string, value: unknown): boolean {
    if (!this.sqlStorage) return false;
    if (this.sqlGet(key) !== undefined) return false;
    this.writeSql(key, value);
    return true;
  }

  private providerDataForResource(row: ProviderResourceSqlRow): unknown {
    const sql = this.sqlStorage!;
    const representation = sql.exec<{ payload_json: string }>("SELECT payload_json FROM provider_representations WHERE resource_id = ? AND validator_revision = ? ORDER BY retrieved_at DESC LIMIT 1", row.resource_id, row.validator_revision ?? 0).toArray()[0];
    if (representation) { const value = JSON.parse(representation.payload_json) as Record<string, unknown>; return value && typeof value === "object" && "data" in value ? value.data : null; }
    if (row.season_year !== null && row.validator_revision !== null) {
      const table = this.schemaKind === "event" ? "event_provider_responses" : "team_provider_responses";
      const response = sql.exec<{ response_json: string }>("SELECT response_json FROM " + table + " WHERE season_year = ? AND provider = ? AND resource_type = ? AND resource_key = ? AND response_version = ?", row.season_year, row.provider, row.resource_kind, row.storage_key.slice("endpoint:".length), row.validator_revision).toArray()[0];
      if (response) return JSON.parse(response.response_json);
    }
    return null;
  }

  private readEventData(row: ProviderResourceSqlRow, providerData: unknown): unknown {
    const sql = this.sqlStorage!, year = row.season_year, eventKey = row.scope_key;
    if (year === null || !eventKey) return providerData;
    if (row.provider === "tba" && row.resource_kind === "event") {
      const value = sql.exec<Record<string, unknown>>("SELECT name, event_type, city, state_prov, country, start_date, end_date, timezone FROM event_metadata WHERE season_year = ? AND event_key = ? ORDER BY normalized_revision DESC LIMIT 1", year, eventKey).toArray()[0];
      if (!value) return providerData;
      const raw = providerData && typeof providerData === "object" ? providerData as Record<string, unknown> : {};
      return { ...raw, key: eventKey, name: value.name ?? raw.name ?? null, event_type: raw.event_type ?? (value.event_type == null ? null : Number(value.event_type)), city: value.city ?? raw.city ?? null, state_prov: value.state_prov ?? raw.state_prov ?? null, country: value.country ?? raw.country ?? null, start_date: value.start_date ?? raw.start_date ?? null, end_date: value.end_date ?? raw.end_date ?? null, timezone: value.timezone ?? raw.timezone ?? null };
    }
    if (row.provider === "tba" && row.resource_kind === "matches") {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM event_matches WHERE season_year = ? AND event_key = ?", year, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const matches = sql.exec<Record<string, unknown>>("SELECT match_key, comp_level, set_number, match_number, scheduled_time, actual_time, predicted_time, post_result_time, winning_alliance FROM event_matches WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY CASE comp_level WHEN 'qm' THEN 0 WHEN 'ef' THEN 1 WHEN 'qf' THEN 2 WHEN 'sf' THEN 3 WHEN 'f' THEN 4 ELSE 5 END, set_number, match_number", year, eventKey, revision).toArray();
      const raw = Array.isArray(providerData) ? providerData : [];
      const rawByKey = new Map(raw.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).key === "string").map((item) => [(item as Record<string, unknown>).key as string, item as Record<string, unknown>]));
      const allianceRows = sql.exec<Record<string, unknown>>("SELECT match_key, alliance_color, score FROM event_match_alliances WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const teamRows = sql.exec<Record<string, unknown>>("SELECT match_key, alliance_color, team_key, is_surrogate, is_dq FROM event_match_alliance_teams WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY team_order", year, eventKey, revision).toArray();
      const scoreRows = sql.exec<Record<string, unknown>>("SELECT match_key, alliance_color, metric_key, numeric_value, text_value FROM event_match_score_breakdowns WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const videoRows = sql.exec<Record<string, unknown>>("SELECT match_key, video_type, video_key FROM event_match_videos WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const group = (items: Record<string, unknown>[]) => { const result = new Map<string, Record<string, unknown>[]>(); for (const item of items) { const key = String(item.match_key), list = result.get(key) ?? []; list.push(item); result.set(key, list); } return result; };
      const allianceMap = group(allianceRows), teamMap = group(teamRows), scoreMap = group(scoreRows), videoMap = group(videoRows);
      return matches.map((match) => {
        const key = String(match.match_key), base = rawByKey.get(key) ?? {};
        const original = base.alliances && typeof base.alliances === "object" ? base.alliances as Record<string, Record<string, unknown>> : {};
        const alliances: Record<string, Record<string, unknown>> = { red: { ...(original.red ?? {}) }, blue: { ...(original.blue ?? {}) } };
        const currentAlliances = allianceMap.get(key) ?? [], currentTeams = teamMap.get(key) ?? [];
        for (const color of ["red", "blue"] as const) {
          const alliance = alliances[color]!, score = currentAlliances.find((item) => item.alliance_color === color)?.score;
          if (score != null) alliance.score = score;
          const teams = currentTeams.filter((item) => item.alliance_color === color);
          alliance.team_keys = teams.map((item) => item.team_key);
          alliance.surrogate_team_keys = teams.filter((item) => item.is_surrogate === 1).map((item) => item.team_key);
          alliance.dq_team_keys = teams.filter((item) => item.is_dq === 1).map((item) => item.team_key);
        }
        const currentScores = scoreMap.get(key) ?? [], breakdown: Record<string, Record<string, unknown>> = { red: {}, blue: {} };
        for (const item of currentScores) { const color = item.alliance_color === "blue" ? "blue" : "red"; const value = item.numeric_value !== null ? item.numeric_value : item.text_value === "true" ? true : item.text_value === "false" ? false : item.text_value; breakdown[color]![String(item.metric_key)] = value; }
        const videos = (videoMap.get(key) ?? []).map((item) => ({ type: item.video_type, key: item.video_key }));
        return { ...base, key, comp_level: match.comp_level, set_number: match.set_number, match_number: match.match_number, time: match.scheduled_time ?? base.time ?? null, actual_time: match.actual_time ?? base.actual_time ?? null, predicted_time: match.predicted_time ?? base.predicted_time ?? null, post_result_time: match.post_result_time ?? base.post_result_time ?? null, winning_alliance: match.winning_alliance ?? base.winning_alliance ?? null, alliances, score_breakdown: currentScores.length ? breakdown : base.score_breakdown ?? {}, videos: videos.length ? videos : base.videos ?? [] };
      });
    }
    if (row.provider === "tba" && row.resource_kind === "teams") {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM event_teams WHERE season_year = ? AND event_key = ?", year, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const rows = sql.exec<{ team_key: string }>("SELECT team_key FROM event_teams WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY team_key", year, eventKey, revision).toArray();
      const raw = Array.isArray(providerData) ? providerData : [];
      const map = new Map(raw.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).key === "string").map((item) => [(item as Record<string, unknown>).key as string, item]));
      return rows.map((item) => map.get(item.team_key) ?? { key: item.team_key });
    }
    const makeRecord = (wins: unknown, losses: unknown, ties: unknown) =>
      wins === null && losses === null && ties === null ? null : { wins, losses, ties };

    if (row.provider === "tba" && row.resource_kind === "teams/statuses") {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM event_team_statuses WHERE season_year = ? AND event_key = ?", year, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_team_statuses WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const result: Record<string, unknown> = {};
      for (const item of rows) {
        const teamKey = String(item.team_key);
        const sortOrders = sql.exec<{ numeric_value: number }>("SELECT numeric_value FROM event_team_status_sort_orders WHERE season_year = ? AND event_key = ? AND team_key = ? AND normalized_revision = ? ORDER BY sort_order", year, eventKey, teamKey, revision).toArray().map((value) => value.numeric_value);
        const sortInfo = sql.exec<Record<string, unknown>>("SELECT name, precision FROM event_team_status_sort_order_info WHERE season_year = ? AND event_key = ? AND team_key = ? AND normalized_revision = ? ORDER BY sort_order", year, eventKey, teamKey, revision).toArray();
        const hasQual = item.qual_num_teams !== null || item.qual_status !== null || item.qual_rank !== null || item.qual_matches_played !== null;
        const hasAlliance = item.alliance_number !== null || item.alliance_name !== null;
        const hasPlayoff = item.playoff_type !== null || item.playoff_level !== null || item.playoff_status !== null;
        const qual = hasQual ? {
          num_teams: item.qual_num_teams, status: item.qual_status,
          ranking: item.qual_rank === null && item.qual_matches_played === null && item.qual_average === null ? null : {
            rank: item.qual_rank, matches_played: item.qual_matches_played, qual_average: item.qual_average, dq: item.qual_dq,
            team_key: teamKey, record: makeRecord(item.qual_record_wins, item.qual_record_losses, item.qual_record_ties),
            sort_orders: sortOrders,
          },
          sort_order_info: sortInfo,
        } : null;
        const alliance = hasAlliance ? {
          name: item.alliance_name, number: item.alliance_number, pick: item.alliance_pick,
          backup: item.alliance_backup_in === null && item.alliance_backup_out === null ? null : { in: item.alliance_backup_in, out: item.alliance_backup_out },
        } : null;
        const playoff = hasPlayoff ? {
          playoff_type: item.playoff_type, level: item.playoff_level, status: item.playoff_status,
          playoff_average: item.playoff_average, round_robin_rank: item.playoff_round_robin_rank,
          advanced_to_round_robin_finals: item.playoff_advanced_to_round_robin_finals === null ? undefined : Boolean(item.playoff_advanced_to_round_robin_finals),
          double_elim_round: item.playoff_double_elim_round,
          record: makeRecord(item.playoff_record_wins, item.playoff_record_losses, item.playoff_record_ties),
          current_level_record: makeRecord(item.playoff_current_level_wins, item.playoff_current_level_losses, item.playoff_current_level_ties),
        } : null;
        result[teamKey] = {
          qual, alliance, playoff, alliance_status_str: item.alliance_status_str,
          playoff_status_str: item.playoff_status_str, overall_status_str: item.overall_status_str,
          next_match_key: item.next_match_key, last_match_key: item.last_match_key, pit_location: item.pit_location,
        };
      }
      return result;
    }

    if (row.provider === "tba" && row.resource_kind === "oprs") {
      const rows = sql.exec<Record<string, unknown>>("SELECT team_key, opr, dpr, ccwm FROM event_opr_metrics WHERE season_year = ? AND event_key = ? AND normalized_revision = (SELECT MAX(normalized_revision) FROM event_opr_metrics WHERE season_year = ? AND event_key = ?)", year, eventKey, year, eventKey).toArray();
      if (!rows.length) return providerData;
      const result = { oprs: {} as Record<string, number>, dprs: {} as Record<string, number>, ccwms: {} as Record<string, number> };
      for (const item of rows) {
        const teamKey = String(item.team_key);
        if (typeof item.opr === "number") result.oprs[teamKey] = item.opr;
        if (typeof item.dpr === "number") result.dprs[teamKey] = item.dpr;
        if (typeof item.ccwm === "number") result.ccwms[teamKey] = item.ccwm;
      }
      return result;
    }

    if (row.provider === "tba" && row.resource_kind === "alliances") {
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_playoff_alliances WHERE season_year = ? AND event_key = ? AND normalized_revision = (SELECT MAX(normalized_revision) FROM event_playoff_alliances WHERE season_year = ? AND event_key = ?) ORDER BY alliance_order", year, eventKey, year, eventKey).toArray();
      if (!rows.length) return providerData;
      return rows.map((item) => {
        const allianceNumber = Number(item.alliance_number);
        const teams = sql.exec<Record<string, unknown>>("SELECT list_kind, team_key FROM event_playoff_alliance_teams WHERE season_year = ? AND event_key = ? AND alliance_number = ? AND normalized_revision = ? ORDER BY list_kind, team_order", year, eventKey, allianceNumber, item.normalized_revision).toArray();
        const picks = teams.filter((team) => team.list_kind === "pick").map((team) => team.team_key);
        const declines = teams.filter((team) => team.list_kind === "decline").map((team) => team.team_key);
        const status = item.status === null && item.playoff_type === null && item.level === null ? undefined : {
          playoff_average: item.playoff_average, playoff_type: item.playoff_type, level: item.level, status: item.status,
          advanced_to_round_robin_finals: item.advanced_to_round_robin_finals === null ? undefined : Boolean(item.advanced_to_round_robin_finals),
          double_elim_round: item.double_elim_round, round_robin_rank: item.round_robin_rank,
          record: makeRecord(item.record_wins, item.record_losses, item.record_ties),
          current_level_record: makeRecord(item.current_level_wins, item.current_level_losses, item.current_level_ties),
        };
        return { name: item.name, backup: item.backup_in === null && item.backup_out === null ? null : { in: item.backup_in, out: item.backup_out }, picks, declines, ...(status ? { status } : {}) };
      });
    }

    if (row.provider === "tba" && row.resource_kind === "rankings") {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM event_rankings WHERE season_year = ? AND event_key = ?", year, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_rankings WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY rank", year, eventKey, revision).toArray();
      const sortInfo = sql.exec<Record<string, unknown>>("SELECT name, precision FROM event_ranking_sort_order_info WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY sort_order", year, eventKey, revision).toArray();
      const extraInfo = sql.exec<Record<string, unknown>>("SELECT name, precision FROM event_ranking_extra_stats_info WHERE season_year = ? AND event_key = ? AND normalized_revision = ? ORDER BY stat_order", year, eventKey, revision).toArray();
      const rankings = rows.map((item) => {
        const teamKey = String(item.team_key);
        const sortOrders = sql.exec<{ numeric_value: number }>("SELECT numeric_value FROM event_ranking_sort_orders WHERE season_year = ? AND event_key = ? AND team_key = ? AND normalized_revision = ? ORDER BY sort_order", year, eventKey, teamKey, revision).toArray().map((value) => value.numeric_value);
        const extraStats = sql.exec<{ numeric_value: number }>("SELECT numeric_value FROM event_ranking_extra_stats WHERE season_year = ? AND event_key = ? AND team_key = ? AND normalized_revision = ? ORDER BY stat_order", year, eventKey, teamKey, revision).toArray().map((value) => value.numeric_value);
        return { team_key: teamKey, rank: item.rank, matches_played: item.matches_played, qual_average: item.qual_average,
          dq: item.dq, record: makeRecord(item.record_wins, item.record_losses, item.record_ties), sort_orders: sortOrders, extra_stats: extraStats };
      });
      return { rankings, sort_order_info: sortInfo, extra_stats_info: extraInfo };
    }

    if (row.provider === "tba" && row.resource_kind === "awards") {
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_awards WHERE season_year = ? AND event_key = ? AND normalized_revision = (SELECT MAX(normalized_revision) FROM event_awards WHERE season_year = ? AND event_key = ?) ORDER BY award_index", year, eventKey, year, eventKey).toArray();
      if (!rows.length) return providerData;
      return rows.map((item) => {
        const recipients = sql.exec<Record<string, unknown>>("SELECT team_key, awardee FROM event_award_recipients WHERE season_year = ? AND event_key = ? AND award_index = ? AND normalized_revision = ? ORDER BY recipient_index", year, eventKey, item.award_index, item.normalized_revision).toArray();
        return { name: item.name, award_type: item.award_type, event_key: eventKey, year: item.award_year, recipient_list: recipients };
      });
    }

    if (row.provider === "tba" && (row.resource_kind === "district_points" || row.resource_kind === "advancement_points")) {
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_team_points WHERE season_year = ? AND event_key = ? AND points_kind = ? AND normalized_revision = (SELECT MAX(normalized_revision) FROM event_team_points WHERE season_year = ? AND event_key = ? AND points_kind = ?)", year, eventKey, row.resource_kind, year, eventKey, row.resource_kind).toArray();
      if (!rows.length) return providerData;
      const points: Record<string, unknown> = {}, tiebreakers: Record<string, unknown> = {};
      for (const item of rows) {
        const teamKey = String(item.team_key);
        points[teamKey] = { total: item.total, alliance_points: item.alliance_points, elim_points: item.elim_points, award_points: item.award_points, qual_points: item.qual_points, ...(item.rookie_bonus === null ? {} : { rookie_bonus: item.rookie_bonus }) };
        const ties = sql.exec<Record<string, unknown>>("SELECT tiebreaker_key, ordinal, numeric_value FROM event_team_point_tiebreakers WHERE season_year = ? AND event_key = ? AND points_kind = ? AND team_key = ? AND normalized_revision = ? ORDER BY tiebreaker_key, ordinal", year, eventKey, row.resource_kind, teamKey, item.normalized_revision).toArray();
        const entry: Record<string, unknown> = {};
        const scores = ties.filter((tie) => tie.tiebreaker_key === "highest_match_scores").map((tie) => tie.numeric_value);
        if (scores.length) entry.highest_match_scores = scores;
        const wins = ties.find((tie) => tie.tiebreaker_key === "qual_wins");
        if (wins) entry.qual_wins = wins.numeric_value;
        if (Object.keys(entry).length) tiebreakers[teamKey] = entry;
      }
      return { points, tiebreakers };
    }

    if (row.provider === "tba" && row.resource_kind === "media") {
      const rows = sql.exec<Record<string, unknown>>("SELECT * FROM event_media WHERE season_year = ? AND event_key = ? AND normalized_revision = (SELECT MAX(normalized_revision) FROM event_media WHERE season_year = ? AND event_key = ?) ORDER BY media_index", year, eventKey, year, eventKey).toArray();
      if (!rows.length) return providerData;
      const raw = Array.isArray(providerData) ? providerData : [];
      return rows.map((item) => {
        const teamKeys = sql.exec<{ team_key: string }>("SELECT team_key FROM event_media_team_keys WHERE season_year = ? AND event_key = ? AND media_index = ? AND normalized_revision = ? ORDER BY team_order", year, eventKey, item.media_index, item.normalized_revision).toArray().map((value) => value.team_key);
        const rawItem = raw[Number(item.media_index)];
        const base = rawItem && typeof rawItem === "object" ? rawItem as Record<string, unknown> : {};
        return { ...base, type: item.media_type, foreign_key: item.foreign_key, preferred: item.preferred === null ? undefined : Boolean(item.preferred), direct_url: item.direct_url, team_keys: teamKeys };
      });
    }

    if (row.provider === "statbotics" && row.resource_kind === "matches") {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM event_statbotics_matches WHERE season_year = ? AND event_key = ?", year, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const matches = sql.exec<Record<string, unknown>>("SELECT match_key, winning_alliance, red_score, blue_score FROM event_statbotics_matches WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const raw = Array.isArray(providerData) ? providerData : [];
      const rawByKey = new Map(raw.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).key === "string").map((item) => [(item as Record<string, unknown>).key as string, item as Record<string, unknown>]));
      const epaRows = sql.exec<Record<string, unknown>>("SELECT match_key, team_number, pre_epa, pre_auto_epa, pre_teleop_epa, pre_endgame_epa, post_epa, post_auto_epa, post_teleop_epa, post_endgame_epa FROM event_match_statbotics_team_epa WHERE season_year = ? AND event_key = ? AND normalized_revision = ?", year, eventKey, revision).toArray();
      const byMatch = new Map<string, Record<string, unknown>[]>();
      for (const item of epaRows) { const key = String(item.match_key), values = byMatch.get(key) ?? []; values.push(item); byMatch.set(key, values); }
      return matches.map((match) => {
        const key = String(match.match_key), base = rawByKey.get(key) ?? {};
        const pre: Record<string, unknown> = {}, post: Record<string, unknown> = {};
        for (const item of byMatch.get(key) ?? []) {
          const team = String(item.team_number);
          pre[team] = { epa: item.pre_epa, auto_epa: item.pre_auto_epa, teleop_epa: item.pre_teleop_epa, endgame_epa: item.pre_endgame_epa };
          post[team] = { epa: item.post_epa, auto_epa: item.post_auto_epa, teleop_epa: item.post_teleop_epa, endgame_epa: item.post_endgame_epa };
        }
        const result = base.result && typeof base.result === "object" ? base.result as Record<string, unknown> : {};
        return { ...base, key, result: { ...result, winner: match.winning_alliance, red_score: match.red_score, blue_score: match.blue_score },
          pre_epas: Object.keys(pre).length ? pre : base.pre_epas ?? {}, epas: Object.keys(post).length ? post : base.epas ?? {} };
      });
    }

    return providerData;
  }

  private readTeamData(row: ProviderResourceSqlRow, providerData: unknown): unknown {
    const sql = this.sqlStorage!, teamKey = row.scope_key;
    if (!teamKey) return providerData;
    if (row.provider === "tba" && row.resource_kind === "team") {
      const normalized = sql.exec<Record<string, unknown>>("SELECT team_number, nickname, name, city, state_prov, country, website, rookie_year FROM team_metadata WHERE team_key = ?", teamKey).toArray()[0];
      if (!normalized) return providerData;
      const raw = providerData && typeof providerData === "object" ? providerData as Record<string, unknown> : {};
      return { ...raw, key: teamKey, ...normalized };
    }
    if (row.provider === "tba" && row.resource_kind.startsWith("events/") && row.season_year !== null) {
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM team_season_events WHERE season_year = ? AND team_key = ?", row.season_year, teamKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const rows = sql.exec<{ event_key: string; event_order: number }>("SELECT event_key, event_order FROM team_season_events WHERE season_year = ? AND team_key = ? AND normalized_revision = ? ORDER BY event_order", row.season_year, teamKey, revision).toArray();
      const raw = Array.isArray(providerData) ? providerData : [];
      const map = new Map(raw.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).key === "string").map((item) => [(item as Record<string, unknown>).key as string, item]));
      return rows.map((item) => ({ ...(map.get(item.event_key) ?? { key: item.event_key }), key: item.event_key }));
    }
    if (row.provider === "tba" && row.resource_kind.startsWith("event/") && row.resource_kind.endsWith("/matches") && row.season_year !== null) {
      const eventKey = row.resource_kind.split("/")[1];
      if (!eventKey) return providerData;
      const revision = sql.exec<{ revision: number | null }>("SELECT MAX(normalized_revision) AS revision FROM team_event_matches WHERE season_year = ? AND team_key = ? AND event_key = ?", row.season_year, teamKey, eventKey).toArray()[0]?.revision;
      if (revision == null) return providerData;
      const rows = sql.exec<{ match_key: string }>("SELECT match_key FROM team_event_matches WHERE season_year = ? AND team_key = ? AND event_key = ? AND normalized_revision = ?", row.season_year, teamKey, eventKey, revision).toArray();
      const allowed = new Set(rows.map((item) => item.match_key));
      const raw = Array.isArray(providerData) ? providerData : [];
      const matches = raw.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).key === "string" && allowed.has((item as Record<string, unknown>).key as string));
      if (matches.length) return matches;
      return rows.map((item) => ({ key: item.match_key }));
    }
    return providerData;
  }

  private sqlGet<T>(key: string): T | undefined {
    const sql = this.sqlStorage!, table = classify(key);
    if (table === "provider_resources") {
      const row = sql.exec<ProviderResourceSqlRow>("SELECT resource_id, storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at FROM provider_resources WHERE storage_key = ?", key).toArray()[0];
      if (!row) return undefined;
      const providerData = this.providerDataForResource(row);
      const state: Record<string, unknown> = { endpoint: row.storage_key.slice("endpoint:".length), status: row.status ?? "unavailable", data: providerData, providerData, etag: row.etag, lastFetchedAt: row.last_fetched_at, expiresAt: row.expires_at, revision: row.content_revision ?? 0, validatorRevision: row.validator_revision ?? 0, lastAttemptAt: row.last_attempt_at, lastWebhookAt: row.last_webhook_at };
      state.data = this.schemaKind === "event" ? this.readEventData(row, providerData) : this.readTeamData(row, providerData);
      return state as T;
    }
    const column = tableKeyColumn(table);
    const row = sql.exec<SqlRecord>("SELECT payload_json FROM " + table + " WHERE " + column + " = ?", key).toArray()[0];
    return row ? JSON.parse(row.payload_json) as T : undefined;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (!this.sqlStorage) return this.storage.get<T>(key);
    const value = this.sqlGet<T>(key);
    if (value !== undefined || this.completedMigrationImportedCount() !== null) return value;
    return this.storage.get<T>(key);
  }

  private writeEventDomainRows(
    key: string,
    value: unknown,
    fields: Record<string, unknown>,
  ): void {
    if (this.schemaKind !== "event" || !this.sqlStorage) return;
    const state = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const eventKey = typeof fields.scope_key === "string" ? fields.scope_key : null;
    const seasonYear = typeof fields.season_year === "number" ? fields.season_year : null;
    const provider = typeof fields.provider === "string" ? fields.provider : null;
    const resourceType = typeof fields.resource_kind === "string" ? fields.resource_kind : null;
    const endpoint = typeof state.endpoint === "string" ? state.endpoint : key.slice("endpoint:".length);
    const responseVersion = typeof state.validatorRevision === "number" ? state.validatorRevision : 0;
    const normalizedRevision = typeof state.revision === "number" ? state.revision : 0;
    if (!eventKey || !seasonYear || !provider || !resourceType || responseVersion < 1) return;

    const sql = this.sqlStorage;
    const now = Date.now();
    const fetchedAt = typeof state.lastFetchedAt === "number" ? state.lastFetchedAt : now;
    const etag = typeof state.etag === "string" ? state.etag : null;
    const providerData = state.providerData;
    if (providerData !== null && providerData !== undefined) {
      const responseJson = parsePayload(providerData);
      let hash = 0x811c9dc5;
      for (let index = 0; index < responseJson.length; index += 1) {
        hash ^= responseJson.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
      }
      const contentHash = hash.toString(16).padStart(8, "0");
      sql.exec(
        `INSERT OR IGNORE INTO event_provider_responses(
          season_year, provider, resource_type, resource_key, response_version,
          etag, last_modified, fetched_at, http_status, content_hash, response_json
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 200, ?, ?)`,
        seasonYear, provider, resourceType, endpoint, responseVersion, etag,
        fetchedAt, contentHash, responseJson,
      );
      sql.exec(
        `INSERT INTO event_provider_response_current(
          season_year, provider, resource_type, resource_key, response_version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(season_year, provider, resource_type, resource_key)
        DO UPDATE SET response_version = excluded.response_version, updated_at = excluded.updated_at
        WHERE event_provider_response_current.response_version < excluded.response_version`,
        seasonYear, provider, resourceType, endpoint, responseVersion, now,
      );
    }

    if (normalizedRevision < 1) return;
    const source = [provider, resourceType, endpoint, responseVersion] as const;
    const data = state.data;

    if (provider === "tba" && resourceType === "event" && data && typeof data === "object") {
      const event = data as Record<string, unknown>;
      sql.exec(
        `INSERT OR IGNORE INTO event_metadata(
          season_year, event_key, name, event_type, city, state_prov, country,
          start_date, end_date, timezone, source_provider, source_resource_type,
          source_resource_key, source_response_version, normalized_revision, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        seasonYear, eventKey,
        typeof event.name === "string" ? event.name : null,
        event.event_type == null ? null : String(event.event_type),
        typeof event.city === "string" ? event.city : null,
        typeof event.state_prov === "string" ? event.state_prov : null,
        typeof event.country === "string" ? event.country : null,
        typeof event.start_date === "string" ? event.start_date : null,
        typeof event.end_date === "string" ? event.end_date : null,
        typeof event.timezone === "string" ? event.timezone : null,
        ...source.slice(0, 3), source[3], normalizedRevision, now,
      );
      return;
    }

    if (provider === "tba" && resourceType === "matches" && Array.isArray(data)) {
      for (const item of data) {
        if (!item || typeof item !== "object") continue;
        const match = item as Record<string, unknown>;
        const matchKey = typeof match.key === "string" ? match.key : null;
        const compLevel = typeof match.comp_level === "string" ? match.comp_level : null;
        const setNumber = typeof match.set_number === "number" ? match.set_number : null;
        const matchNumber = typeof match.match_number === "number" ? match.match_number : null;
        if (!matchKey || !compLevel || setNumber === null || matchNumber === null) continue;
        const alliances = match.alliances && typeof match.alliances === "object"
          ? match.alliances as Record<string, unknown> : {};
        const red = alliances.red && typeof alliances.red === "object"
          ? alliances.red as Record<string, unknown> : {};
        const blue = alliances.blue && typeof alliances.blue === "object"
          ? alliances.blue as Record<string, unknown> : {};
        sql.exec(
          `INSERT OR IGNORE INTO event_matches(
            season_year, event_key, match_key, comp_level, set_number, match_number,
            scheduled_time, actual_time, predicted_time, post_result_time,
            winning_alliance, red_score, blue_score, normalized_revision,
            source_provider, source_resource_type, source_resource_key,
            source_response_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seasonYear, eventKey, matchKey, compLevel, setNumber, matchNumber,
          typeof match.time === "number" ? match.time : null,
          typeof match.actual_time === "number" ? match.actual_time : null,
          typeof match.predicted_time === "number" ? match.predicted_time : null,
          typeof match.post_result_time === "number" ? match.post_result_time : null,
          typeof match.winning_alliance === "string" ? match.winning_alliance : null,
          typeof red.score === "number" ? red.score : null,
          typeof blue.score === "number" ? blue.score : null,
          normalizedRevision, ...source, now,
        );
        for (const color of ["red", "blue"] as const) {
          const alliance = color === "red" ? red : blue;
          sql.exec(
            `INSERT OR IGNORE INTO event_match_alliances(
              season_year, event_key, match_key, normalized_revision, alliance_color, score
            ) VALUES (?, ?, ?, ?, ?, ?)`,
            seasonYear, eventKey, matchKey, normalizedRevision, color,
            typeof alliance.score === "number" ? alliance.score : null,
          );
          const teams = Array.isArray(alliance.team_keys) ? alliance.team_keys : [];
          const surrogates = new Set(Array.isArray(alliance.surrogate_team_keys) ? alliance.surrogate_team_keys : []);
          const disqualified = new Set(Array.isArray(alliance.dq_team_keys) ? alliance.dq_team_keys : []);
          teams.forEach((team, teamOrder) => {
            if (typeof team !== "string") return;
            sql.exec(
              `INSERT OR IGNORE INTO event_match_alliance_teams(
                season_year, event_key, match_key, normalized_revision, alliance_color,
                team_key, team_order, is_surrogate, is_dq
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              seasonYear, eventKey, matchKey, normalizedRevision, color, team, teamOrder,
              surrogates.has(team) ? 1 : 0, disqualified.has(team) ? 1 : 0,
            );
          });
        }
        const breakdowns = match.score_breakdown && typeof match.score_breakdown === "object"
          ? match.score_breakdown as Record<string, unknown> : {};
        for (const color of ["red", "blue"] as const) {
          const breakdown = breakdowns[color] && typeof breakdowns[color] === "object"
            ? breakdowns[color] as Record<string, unknown> : {};
          for (const [metricKey, metricValue] of Object.entries(breakdown)) {
            if (typeof metricValue === "number") {
              sql.exec(
                `INSERT OR IGNORE INTO event_match_score_breakdowns(
                  season_year, event_key, match_key, normalized_revision, alliance_color,
                  metric_key, numeric_value, text_value
                ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
                seasonYear, eventKey, matchKey, normalizedRevision, color, metricKey, metricValue,
              );
            } else if (typeof metricValue === "string" || typeof metricValue === "boolean") {
              sql.exec(
                `INSERT OR IGNORE INTO event_match_score_breakdowns(
                  season_year, event_key, match_key, normalized_revision, alliance_color,
                  metric_key, numeric_value, text_value
                ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
                seasonYear, eventKey, matchKey, normalizedRevision, color, metricKey, String(metricValue),
              );
            }
          }
        }
        if (Array.isArray(match.videos)) {
          for (const video of match.videos) {
            if (!video || typeof video !== "object") continue;
            const videoRecord = video as Record<string, unknown>;
            if (typeof videoRecord.type !== "string" || typeof videoRecord.key !== "string") continue;
            sql.exec(
              `INSERT OR IGNORE INTO event_match_videos(
                season_year, event_key, match_key, normalized_revision, video_type, video_key
              ) VALUES (?, ?, ?, ?, ?, ?)`,
              seasonYear, eventKey, matchKey, normalizedRevision, videoRecord.type, videoRecord.key,
            );
          }
        }
      }
      return;
    }

    if (provider === "tba" && resourceType === "teams" && Array.isArray(data)) {
      for (const item of data) {
        if (!item || typeof item !== "object") continue;
        const teamKey = (item as Record<string, unknown>).key;
        if (typeof teamKey !== "string") continue;
        sql.exec(
          `INSERT OR IGNORE INTO event_teams(
            season_year, event_key, team_key, normalized_revision, source_provider,
            source_resource_type, source_resource_key, source_response_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seasonYear, eventKey, teamKey, normalizedRevision, ...source, now,
        );
      }
      return;
    }

    const number = (value: unknown): number | null => typeof value === "number" ? value : null;
    const string = (value: unknown): string | null => typeof value === "string" ? value : null;
    const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};

    if (provider === "tba" && resourceType === "teams/statuses" && data && typeof data === "object" && !Array.isArray(data)) {
      for (const [teamKey, rawStatus] of Object.entries(data as Record<string, unknown>)) {
        const status = object(rawStatus), qual = object(status.qual), ranking = object(qual.ranking);
        const qualRecord = object(ranking.record), alliance = object(status.alliance), backup = object(alliance.backup);
        const playoff = object(status.playoff), playoffRecord = object(playoff.record), currentRecord = object(playoff.current_level_record);
        sql.exec("INSERT OR IGNORE INTO event_team_statuses(season_year, event_key, team_key, normalized_revision, alliance_status_str, playoff_status_str, overall_status_str, next_match_key, last_match_key, pit_location, qual_num_teams, qual_status, qual_rank, qual_matches_played, qual_average, qual_dq, qual_record_wins, qual_record_losses, qual_record_ties, alliance_name, alliance_number, alliance_pick, alliance_backup_in, alliance_backup_out, playoff_type, playoff_level, playoff_status, playoff_average, playoff_round_robin_rank, playoff_advanced_to_round_robin_finals, playoff_double_elim_round, playoff_record_wins, playoff_record_losses, playoff_record_ties, playoff_current_level_wins, playoff_current_level_losses, playoff_current_level_ties, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, teamKey, normalizedRevision,
          string(status.alliance_status_str), string(status.playoff_status_str), string(status.overall_status_str),
          string(status.next_match_key), string(status.last_match_key), string(status.pit_location),
          number(qual.num_teams), string(qual.status), number(ranking.rank), number(ranking.matches_played),
          number(ranking.qual_average), number(ranking.dq), number(qualRecord.wins), number(qualRecord.losses), number(qualRecord.ties),
          string(alliance.name), number(alliance.number), number(alliance.pick), string(backup.in), string(backup.out),
          string(playoff.playoff_type), string(playoff.level), string(playoff.status), number(playoff.playoff_average),
          number(playoff.round_robin_rank), typeof playoff.advanced_to_round_robin_finals === "boolean" ? Number(playoff.advanced_to_round_robin_finals) : null,
          string(playoff.double_elim_round), number(playoffRecord.wins), number(playoffRecord.losses), number(playoffRecord.ties),
          number(currentRecord.wins), number(currentRecord.losses), number(currentRecord.ties),
          provider, resourceType, endpoint, responseVersion, now);
        if (Array.isArray(ranking.sort_orders)) ranking.sort_orders.forEach((value, index) => {
          if (typeof value === "number") sql.exec("INSERT OR IGNORE INTO event_team_status_sort_orders(season_year, event_key, team_key, normalized_revision, sort_order, numeric_value) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, teamKey, normalizedRevision, index, value);
        });
        if (Array.isArray(qual.sort_order_info)) qual.sort_order_info.forEach((item, index) => {
          const info = object(item);
          sql.exec("INSERT OR IGNORE INTO event_team_status_sort_order_info(season_year, event_key, team_key, normalized_revision, sort_order, name, precision) VALUES (?, ?, ?, ?, ?, ?, ?)", seasonYear, eventKey, teamKey, normalizedRevision, index, string(info.name), number(info.precision));
        });
      }
      return;
    }

    if (provider === "tba" && resourceType === "oprs" && data && typeof data === "object") {
      const values = object(data), oprs = object(values.oprs), dprs = object(values.dprs), ccwms = object(values.ccwms);
      const teamKeys = new Set([...Object.keys(oprs), ...Object.keys(dprs), ...Object.keys(ccwms)]);
      for (const teamKey of teamKeys) sql.exec("INSERT OR IGNORE INTO event_opr_metrics(season_year, event_key, team_key, normalized_revision, opr, dpr, ccwm, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        seasonYear, eventKey, teamKey, normalizedRevision, number(oprs[teamKey]), number(dprs[teamKey]), number(ccwms[teamKey]), provider, resourceType, endpoint, responseVersion, now);
      return;
    }

    if (provider === "tba" && resourceType === "alliances" && Array.isArray(data)) {
      data.forEach((rawAlliance, allianceIndex) => {
        const alliance = object(rawAlliance), backup = object(alliance.backup), status = object(alliance.status);
        const record = object(status.record), currentRecord = object(status.current_level_record);
        const allianceNumber = allianceIndex + 1;
        sql.exec("INSERT OR IGNORE INTO event_playoff_alliances(season_year, event_key, alliance_number, alliance_order, normalized_revision, name, backup_in, backup_out, playoff_average, playoff_type, level, status, advanced_to_round_robin_finals, double_elim_round, round_robin_rank, record_wins, record_losses, record_ties, current_level_wins, current_level_losses, current_level_ties, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, allianceNumber, allianceIndex, normalizedRevision, string(alliance.name),
          string(backup.in), string(backup.out), number(status.playoff_average), string(status.playoff_type), string(status.level), string(status.status),
          typeof status.advanced_to_round_robin_finals === "boolean" ? Number(status.advanced_to_round_robin_finals) : null,
          string(status.double_elim_round), number(status.round_robin_rank),
          number(record.wins), number(record.losses), number(record.ties),
          number(currentRecord.wins), number(currentRecord.losses), number(currentRecord.ties),
          provider, resourceType, endpoint, responseVersion, now);
        for (const [listKind, list] of [["pick", alliance.picks], ["decline", alliance.declines]] as const) {
          if (Array.isArray(list)) list.forEach((teamKey, teamOrder) => {
            if (typeof teamKey === "string") sql.exec("INSERT OR IGNORE INTO event_playoff_alliance_teams(season_year, event_key, alliance_number, normalized_revision, list_kind, team_order, team_key) VALUES (?, ?, ?, ?, ?, ?, ?)", seasonYear, eventKey, allianceNumber, normalizedRevision, listKind, teamOrder, teamKey);
          });
        }
      });
      return;
    }

    if (provider === "tba" && resourceType === "rankings" && data && typeof data === "object") {
      const rankings = object(data).rankings, sortInfo = object(data).sort_order_info, extraInfo = object(data).extra_stats_info;
      if (Array.isArray(sortInfo)) sortInfo.forEach((item, index) => {
        const info = object(item);
        sql.exec("INSERT OR IGNORE INTO event_ranking_sort_order_info(season_year, event_key, normalized_revision, sort_order, name, precision) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, normalizedRevision, index, string(info.name) ?? "", number(info.precision) ?? 0);
      });
      if (Array.isArray(extraInfo)) extraInfo.forEach((item, index) => {
        const info = object(item);
        sql.exec("INSERT OR IGNORE INTO event_ranking_extra_stats_info(season_year, event_key, normalized_revision, stat_order, name, precision) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, normalizedRevision, index, string(info.name) ?? "", number(info.precision) ?? 0);
      });
      if (Array.isArray(rankings)) for (const rawRanking of rankings) {
        const ranking = object(rawRanking), teamKey = string(ranking.team_key);
        if (!teamKey) continue;
        const record = object(ranking.record);
        sql.exec("INSERT OR IGNORE INTO event_rankings(season_year, event_key, team_key, normalized_revision, rank, matches_played, qual_average, dq, record_wins, record_losses, record_ties, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, teamKey, normalizedRevision, number(ranking.rank) ?? 0, number(ranking.matches_played) ?? 0,
          number(ranking.qual_average), number(ranking.dq) ?? 0, number(record.wins), number(record.losses), number(record.ties),
          provider, resourceType, endpoint, responseVersion, now);
        if (Array.isArray(ranking.sort_orders)) ranking.sort_orders.forEach((value, index) => { if (typeof value === "number") sql.exec("INSERT OR IGNORE INTO event_ranking_sort_orders(season_year, event_key, team_key, normalized_revision, sort_order, numeric_value) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, teamKey, normalizedRevision, index, value); });
        if (Array.isArray(ranking.extra_stats)) ranking.extra_stats.forEach((value, index) => { if (typeof value === "number") sql.exec("INSERT OR IGNORE INTO event_ranking_extra_stats(season_year, event_key, team_key, normalized_revision, stat_order, numeric_value) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, teamKey, normalizedRevision, index, value); });
      }
      return;
    }

    if (provider === "tba" && resourceType === "awards" && Array.isArray(data)) {
      data.forEach((rawAward, awardIndex) => {
        const award = object(rawAward);
        sql.exec("INSERT OR IGNORE INTO event_awards(season_year, event_key, award_index, normalized_revision, name, award_type, award_year, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, awardIndex, normalizedRevision, string(award.name) ?? "", number(award.award_type) ?? 0, number(award.year) ?? seasonYear,
          provider, resourceType, endpoint, responseVersion, now);
        if (Array.isArray(award.recipient_list)) award.recipient_list.forEach((rawRecipient, recipientIndex) => {
          const recipient = object(rawRecipient);
          sql.exec("INSERT OR IGNORE INTO event_award_recipients(season_year, event_key, award_index, normalized_revision, recipient_index, team_key, awardee) VALUES (?, ?, ?, ?, ?, ?, ?)",
            seasonYear, eventKey, awardIndex, normalizedRevision, recipientIndex, string(recipient.team_key), string(recipient.awardee));
        });
      });
      return;
    }

    if (provider === "tba" && (resourceType === "district_points" || resourceType === "advancement_points") && data && typeof data === "object") {
      const values = object(data), points = object(values.points), tiebreakers = object(values.tiebreakers);
      for (const [teamKey, rawPoints] of Object.entries(points)) {
        const item = object(rawPoints);
        sql.exec("INSERT OR IGNORE INTO event_team_points(season_year, event_key, points_kind, team_key, normalized_revision, total, alliance_points, elim_points, award_points, qual_points, rookie_bonus, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, resourceType, teamKey, normalizedRevision, number(item.total) ?? 0, number(item.alliance_points) ?? 0, number(item.elim_points) ?? 0, number(item.award_points) ?? 0, number(item.qual_points) ?? 0, number(item.rookie_bonus), provider, resourceType, endpoint, responseVersion, now);
        const tie = object(tiebreakers[teamKey]);
        if (Array.isArray(tie.highest_match_scores)) tie.highest_match_scores.forEach((value, index) => { if (typeof value === "number") sql.exec("INSERT OR IGNORE INTO event_team_point_tiebreakers(season_year, event_key, points_kind, team_key, normalized_revision, tiebreaker_key, ordinal, numeric_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", seasonYear, eventKey, resourceType, teamKey, normalizedRevision, "highest_match_scores", index, value); });
        if (typeof tie.qual_wins === "number") sql.exec("INSERT OR IGNORE INTO event_team_point_tiebreakers(season_year, event_key, points_kind, team_key, normalized_revision, tiebreaker_key, ordinal, numeric_value) VALUES (?, ?, ?, ?, ?, ?, 0, ?)", seasonYear, eventKey, resourceType, teamKey, normalizedRevision, "qual_wins", tie.qual_wins);
      }
      return;
    }

    if (provider === "tba" && resourceType === "media" && Array.isArray(data)) {
      data.forEach((rawMedia, mediaIndex) => {
        const media = object(rawMedia);
        sql.exec("INSERT OR IGNORE INTO event_media(season_year, event_key, media_index, normalized_revision, media_type, foreign_key, preferred, direct_url, source_provider, source_resource_type, source_resource_key, source_response_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          seasonYear, eventKey, mediaIndex, normalizedRevision, string(media.type) ?? "unknown", string(media.foreign_key) ?? "",
          typeof media.preferred === "boolean" ? Number(media.preferred) : null, string(media.direct_url),
          provider, resourceType, endpoint, responseVersion, now);
        if (Array.isArray(media.team_keys)) media.team_keys.forEach((teamKey, teamOrder) => {
          if (typeof teamKey === "string") sql.exec("INSERT OR IGNORE INTO event_media_team_keys(season_year, event_key, media_index, normalized_revision, team_order, team_key) VALUES (?, ?, ?, ?, ?, ?)", seasonYear, eventKey, mediaIndex, normalizedRevision, teamOrder, teamKey);
        });
      });
      return;
    }

    if (provider === "statbotics" && resourceType === "matches" && Array.isArray(data)) {
      for (const item of data) {
        if (!item || typeof item !== "object") continue;
        const match = item as Record<string, unknown>;
        const matchKey = typeof match.key === "string" ? match.key : null;
        if (!matchKey) continue;
        const result = match.result && typeof match.result === "object"
          ? match.result as Record<string, unknown> : {};
        sql.exec(
          `INSERT OR IGNORE INTO event_statbotics_matches(
            season_year, event_key, match_key, comp_level, set_number, match_number,
            match_time, predicted_time, status, winning_alliance, red_score, blue_score,
            normalized_revision, source_provider, source_resource_type, source_resource_key,
            source_response_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seasonYear, eventKey, matchKey,
          typeof match.comp_level === "string" ? match.comp_level : null,
          typeof match.set_number === "number" ? match.set_number : null,
          typeof match.match_number === "number" ? match.match_number : null,
          typeof match.time === "number" ? match.time : null,
          typeof match.predicted_time === "number" ? match.predicted_time : null,
          typeof match.status === "string" ? match.status : null,
          typeof result.winner === "string" ? result.winner : null,
          typeof result.red_score === "number" ? result.red_score : null,
          typeof result.blue_score === "number" ? result.blue_score : null,
          normalizedRevision, ...source, now,
        );
        const preEpas = match.pre_epas && typeof match.pre_epas === "object"
          ? match.pre_epas as Record<string, unknown> : {};
        const postEpas = match.epas && typeof match.epas === "object"
          ? match.epas as Record<string, unknown> : {};
        const teamNumbers = new Set([...Object.keys(preEpas), ...Object.keys(postEpas)]);
        for (const teamText of teamNumbers) {
          const teamNumber = Number(teamText);
          if (!Number.isSafeInteger(teamNumber) || teamNumber < 1) continue;
          const pre = preEpas[teamText] && typeof preEpas[teamText] === "object"
            ? preEpas[teamText] as Record<string, unknown> : {};
          const post = postEpas[teamText] && typeof postEpas[teamText] === "object"
            ? postEpas[teamText] as Record<string, unknown> : {};
          const metric = (record: Record<string, unknown>, name: string) =>
            typeof record[name] === "number" ? record[name] as number : null;
          sql.exec(
            `INSERT OR IGNORE INTO event_match_statbotics_team_epa(
              season_year, event_key, match_key, normalized_revision, team_number,
              pre_epa, pre_auto_epa, pre_teleop_epa, pre_endgame_epa,
              post_epa, post_auto_epa, post_teleop_epa, post_endgame_epa
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            seasonYear, eventKey, matchKey, normalizedRevision, teamNumber,
            metric(pre, "epa"), metric(pre, "auto_epa"), metric(pre, "teleop_epa"), metric(pre, "endgame_epa"),
            metric(post, "epa"), metric(post, "auto_epa"), metric(post, "teleop_epa"), metric(post, "endgame_epa"),
          );
        }
      }
    }
  }

  private writeTeamDomainRows(
    key: string,
    value: unknown,
    fields: Record<string, unknown>,
  ): void {
    if (this.schemaKind !== "team" || !this.sqlStorage) return;
    const state = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const teamKey = typeof fields.scope_key === "string" ? fields.scope_key : null;
    const seasonYear = typeof fields.season_year === "number" ? fields.season_year : null;
    const provider = typeof fields.provider === "string" ? fields.provider : null;
    const resourceType = typeof fields.resource_kind === "string" ? fields.resource_kind : null;
    const endpoint = typeof state.endpoint === "string" ? state.endpoint : key.slice("endpoint:".length);
    const responseVersion = typeof state.validatorRevision === "number" ? state.validatorRevision : 0;
    const normalizedRevision = typeof state.revision === "number" ? state.revision : 0;
    if (!teamKey || !provider || !resourceType || responseVersion < 1) return;

    const sql = this.sqlStorage;
    const now = Date.now();
    const fetchedAt = typeof state.lastFetchedAt === "number" ? state.lastFetchedAt : now;
    const etag = typeof state.etag === "string" ? state.etag : null;
    const providerData = state.providerData;
    if (seasonYear !== null && providerData !== null && providerData !== undefined) {
      const responseJson = parsePayload(providerData);
      let hash = 0x811c9dc5;
      for (let index = 0; index < responseJson.length; index += 1) {
        hash ^= responseJson.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
      }
      const contentHash = hash.toString(16).padStart(8, "0");
      sql.exec(
        `INSERT OR IGNORE INTO team_provider_responses(
          season_year, provider, resource_type, resource_key, response_version,
          etag, last_modified, fetched_at, http_status, content_hash, response_json
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 200, ?, ?)`,
        seasonYear, provider, resourceType, endpoint, responseVersion, etag,
        fetchedAt, contentHash, responseJson,
      );
      sql.exec(
        `INSERT INTO team_provider_response_current(
          season_year, provider, resource_type, resource_key, response_version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(season_year, provider, resource_type, resource_key)
        DO UPDATE SET response_version = excluded.response_version, updated_at = excluded.updated_at
        WHERE team_provider_response_current.response_version < excluded.response_version`,
        seasonYear, provider, resourceType, endpoint, responseVersion, now,
      );
    }

    const data = state.data;
    if (provider === "tba" && resourceType === "team" && data && typeof data === "object" &&
        normalizedRevision > 0) {
      const team = data as Record<string, unknown>;
      const teamNumber = typeof team.team_number === "number"
        ? team.team_number
        : Number(teamKey.replace(/^frc/i, ""));
      const sourceResource = sql.exec<{ resource_id: number }>("SELECT resource_id FROM provider_resources WHERE storage_key = ?", key).toArray()[0];
      if (sourceResource && Number.isSafeInteger(teamNumber) && teamNumber > 0) {
        sql.exec(
          `INSERT INTO team_metadata(
            team_key, team_number, nickname, name, city, state_prov, country,
            website, rookie_year, source_resource_id, normalized_revision, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(team_key) DO UPDATE SET
            team_number=excluded.team_number, nickname=excluded.nickname, name=excluded.name,
            city=excluded.city, state_prov=excluded.state_prov, country=excluded.country,
            website=excluded.website, rookie_year=excluded.rookie_year,
            source_resource_id=excluded.source_resource_id,
            normalized_revision=excluded.normalized_revision, updated_at=excluded.updated_at
          WHERE team_metadata.normalized_revision < excluded.normalized_revision`,
          teamKey, teamNumber,
          typeof team.nickname === "string" ? team.nickname : null,
          typeof team.name === "string" ? team.name : null,
          typeof team.city === "string" ? team.city : null,
          typeof team.state_prov === "string" ? team.state_prov : null,
          typeof team.country === "string" ? team.country : null,
          typeof team.website === "string" ? team.website : null,
          typeof team.rookie_year === "number" ? team.rookie_year : null,
          sourceResource.resource_id,
          normalizedRevision, now,
        );
      }
      return;
    }

    if (seasonYear === null || normalizedRevision < 1) return;
    const source = [provider, resourceType, endpoint, responseVersion] as const;
    if (provider === "tba" && resourceType.split("/")[0] === "events" && Array.isArray(data)) {
      for (const [eventOrder, item] of data.entries()) {
        if (!item || typeof item !== "object") continue;
        const eventKey = (item as Record<string, unknown>).key;
        if (typeof eventKey !== "string") continue;
        sql.exec(
          `INSERT OR IGNORE INTO team_season_events(
            season_year, team_key, event_key, event_order, source_provider,
            source_resource_type, source_resource_key, source_response_version,
            normalized_revision, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seasonYear, teamKey, eventKey, eventOrder, ...source, normalizedRevision, now,
        );
      }
      return;
    }

    const teamEventMatch = endpoint.match(/\/event\/(20\d{2}[a-z0-9_-]+)\/matches(?:\?|$)/i);
    if (provider === "tba" && teamEventMatch && Array.isArray(data)) {
      const eventKey = teamEventMatch[1]!;
      for (const item of data) {
        if (!item || typeof item !== "object") continue;
        const matchKey = (item as Record<string, unknown>).key;
        if (typeof matchKey !== "string") continue;
        sql.exec(
          `INSERT OR IGNORE INTO team_event_matches(
            season_year, team_key, event_key, match_key, normalized_revision,
            source_provider, source_resource_type, source_resource_key,
            source_response_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seasonYear, teamKey, eventKey, matchKey, normalizedRevision, ...source, now,
        );
      }
    }
  }

  private writeSql(key: string, value: unknown): void {
    const sql = this.sqlStorage!;
    const table = classify(key);
    const payload = parsePayload(value);
    const now = Date.now();
    if (table === "provider_resources") {
      const fields = identityFields(key, table, value) as Record<string, unknown>;
      sql.exec("INSERT INTO provider_resources(storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(storage_key) DO UPDATE SET provider=excluded.provider, resource_kind=excluded.resource_kind, scope_key=excluded.scope_key, season_year=excluded.season_year, status=excluded.status, etag=excluded.etag, last_fetched_at=excluded.last_fetched_at, expires_at=excluded.expires_at, validator_revision=excluded.validator_revision, content_revision=excluded.content_revision, last_attempt_at=excluded.last_attempt_at, last_webhook_at=excluded.last_webhook_at, updated_at=excluded.updated_at WHERE provider_resources.status IS NOT excluded.status OR provider_resources.etag IS NOT excluded.etag OR provider_resources.last_fetched_at IS NOT excluded.last_fetched_at OR provider_resources.expires_at IS NOT excluded.expires_at OR provider_resources.validator_revision IS NOT excluded.validator_revision OR provider_resources.content_revision IS NOT excluded.content_revision OR provider_resources.last_attempt_at IS NOT excluded.last_attempt_at OR provider_resources.last_webhook_at IS NOT excluded.last_webhook_at",
        key, fields.provider, fields.resource_kind, fields.scope_key, fields.season_year, fields.status,
        fields.etag, fields.last_fetched_at, fields.expires_at, fields.validator_revision,
        fields.content_revision, fields.last_attempt_at, fields.last_webhook_at, now);
      this.writeEventDomainRows(key, value, fields);
      this.writeTeamDomainRows(key, value, fields);
      return;
    }
    if (table === "provider_representations") {
      const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
      const endpoint = typeof source.endpoint === "string" ? source.endpoint : key.slice("source:".length).replace(/:v\d+$/, "");
      const endpointKey = "endpoint:" + endpoint;
      const validatorRevision = typeof source.validatorRevision === "number" ? source.validatorRevision : 0;
      const retrievedAt = typeof source.retrievedAt === "number" ? source.retrievedAt : now;
      const etag = typeof source.etag === "string" ? source.etag : null;
      const endpointFields = identityFields(endpointKey, "provider_resources", { endpoint, status: "available", etag, lastFetchedAt: retrievedAt, expiresAt: null, validatorRevision, revision: 0, lastAttemptAt: retrievedAt, lastWebhookAt: null }) as Record<string, unknown>;
      sql.exec("INSERT OR IGNORE INTO provider_resources(storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, last_attempt_at, last_webhook_at, updated_at) VALUES (?, ?, ?, ?, ?, 'available', ?, ?, NULL, ?, 0, ?, NULL, ?)",
        endpointKey, endpointFields.provider, endpointFields.resource_kind, endpointFields.scope_key, endpointFields.season_year, etag, retrievedAt, validatorRevision, retrievedAt, now);
      const resource = sql.exec<{ resource_id: number }>("SELECT resource_id FROM provider_resources WHERE storage_key = ?", endpointKey).toArray()[0];
      if (!resource) throw new Error("Provider representation has no resource head: " + endpointKey);
      const representationId = resource.resource_id + "|v" + validatorRevision;
      sql.exec("INSERT OR IGNORE INTO provider_representations(representation_id, storage_key, resource_id, validator_revision, retrieved_at, etag, payload_digest, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        representationId, key, resource.resource_id, validatorRevision, retrievedAt, etag,
        typeof source.payloadDigest === "string" ? source.payloadDigest : null, payload);
      return;
    }
    const fields = identityFields(key, table, value) as Record<string, unknown>;
    if (table === "analytics_records") {
      sql.exec("INSERT INTO analytics_records(record_key, scope_key, season_year, publication_kind, revision, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(record_key) DO UPDATE SET scope_key=excluded.scope_key, season_year=excluded.season_year, publication_kind=excluded.publication_kind, revision=excluded.revision, updated_at=excluded.updated_at, payload_json=excluded.payload_json WHERE analytics_records.payload_json <> excluded.payload_json",
        key, fields.scope_key, fields.season_year, fields.publication_kind, fields.revision, now, payload);
      return;
    }
    sql.exec("INSERT INTO runtime_metadata(record_key, record_kind, scope_key, season_year, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(record_key) DO UPDATE SET record_kind=excluded.record_kind, scope_key=excluded.scope_key, season_year=excluded.season_year, updated_at=excluded.updated_at, payload_json=excluded.payload_json WHERE runtime_metadata.payload_json <> excluded.payload_json",
      key, fields.publication_kind, fields.scope_key, fields.season_year, now, payload);
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    if (!this.sqlStorage) return this.storage.put(key, value);
    this.writeSql(key, value);
  }

  private listSql<T>(options: { prefix?: string; startAfter?: string; endBefore?: string; limit?: number } = {}): Map<string, T> {
    const prefix = options.prefix ?? "";
    const tables: RuntimeTable[] = prefix.startsWith("endpoint:") ? ["provider_resources"]
      : prefix.startsWith("source:") ? ["provider_representations"]
        : prefix.startsWith("analytics:") || prefix.startsWith("team-event-state:") || prefix.startsWith("team-season-analytics:") ? ["analytics_records"]
          : prefix ? ["runtime_metadata"]
            : ["runtime_metadata", "provider_resources", "provider_representations", "analytics_records"];
    const result = new Map<string, T>();
    const upper = prefix ? this.prefixUpperBound(prefix) : undefined;
    for (const table of tables) {
      const keyColumn = storageKeyColumn(table);
      const where: string[] = [];
      const bindings: unknown[] = [];
      if (prefix) { where.push(`${keyColumn} >= ?`); bindings.push(prefix); if (upper) { where.push(`${keyColumn} < ?`); bindings.push(upper); } }
      if (options.startAfter) { where.push(`${keyColumn} > ?`); bindings.push(options.startAfter); }
      if (options.endBefore) { where.push(`${keyColumn} < ?`); bindings.push(options.endBefore); }
      const select = table === "provider_resources" ? keyColumn + " AS record_key" : keyColumn + " AS record_key, payload_json";
      const rows = this.sqlStorage!.exec<SqlRecord>("SELECT " + select + " FROM " + table + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY " + keyColumn + " LIMIT ?", ...bindings, Math.max(1, Math.min(1000, options.limit ?? 1000))).toArray();
      for (const row of rows) {
        if (table === "provider_resources") { const value = this.sqlGet<T>(row.record_key); if (value !== undefined) result.set(row.record_key, value); }
        else result.set(row.record_key, JSON.parse(row.payload_json) as T);
      }
    }
    const sorted = [...result.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, Math.max(1, options.limit ?? 1000));
    return new Map(sorted);
  }

  private prefixUpperBound(prefix: string): string | undefined {
    const points = Array.from(prefix, (character) => character.codePointAt(0)!);
    for (let index = points.length - 1; index >= 0; index -= 1) {
      if (points[index] < 0x10ffff) return String.fromCodePoint(...points.slice(0, index), points[index] + 1);
    }
    return undefined;
  }

  async list<T = unknown>(options?: { prefix?: string; startAfter?: string; endBefore?: string; limit?: number }): Promise<Map<string, T>> {
    if (!this.sqlStorage) return this.storage.list<T>(options);
    const values = this.listSql<T>(options);
    if (this.completedMigrationImportedCount() !== null) return values;
    const legacy = await this.storage.list<T>(options);
    for (const [key, value] of legacy) if (!values.has(key)) values.set(key, value);
    return new Map([...values.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, options?.limit ?? 1000));
  }

  async delete(key: string): Promise<boolean> {
    if (!this.sqlStorage) return this.storage.delete(key);
    const table = classify(key);
    const column = tableKeyColumn(table);
    const canonicalKey = key;
    const result = this.sqlStorage.exec(`DELETE FROM ${table} WHERE ${column} = ?`, canonicalKey);
    // Before the completion marker, reads may still fall back to legacy KV.
    // Keep both stores consistent until the marker commits; afterward SQL is canonical.
    if (this.completedMigrationImportedCount() === null) await this.storage.delete(key);
    return (result.rowsWritten ?? 0) > 0;
  }

  async transaction<T>(callback: (transaction: DurableObjectTransactionLike) => Promise<T>): Promise<T> {
    if (!this.sqlStorage) return this.storage.transaction(callback);
    return this.storage.transaction(async () => callback(this));
  }
}
