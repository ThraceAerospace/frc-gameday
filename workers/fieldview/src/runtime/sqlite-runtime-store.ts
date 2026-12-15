import { EVENT_RUNTIME_SCHEMA_VERSION, EVENT_RUNTIME_SQL_SCHEMA } from "./event-runtime-schema.ts";
import { TEAM_RUNTIME_SCHEMA_VERSION, TEAM_RUNTIME_SQL_SCHEMA } from "./team-runtime-schema.ts";
import type {
  DurableObjectSqlLike,
  DurableObjectStorageLike,
  DurableObjectTransactionLike,
} from "./cloudflare.ts";

type RuntimeTable = "runtime_metadata" | "provider_resources" | "provider_representations" | "analytics_records";
type SqlRecord = { record_key: string; payload_json: string };
type SqlTableCounts = { runtime_metadata: number; provider_resources: number; provider_representations: number; analytics_records: number };

/**
 * Relational schema used by the per-object SQLite databases. EventState and
 * TeamState are intentionally absent: they remain read-time projections.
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
    case "provider_resources": return "resource_id";
    case "provider_representations": return "representation_id";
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
    const table = classify(key);
    const payload = parsePayload(value);
    const now = Date.now();
    if (table === "provider_resources") {
      const fields = identityFields(key, table, value) as ReturnType<typeof identityFields> & Record<string, unknown>;
      const result = this.sqlStorage.exec(
        `INSERT OR IGNORE INTO provider_resources(resource_id, storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        canonicalResourceIdentity(key, table), key, fields.provider, fields.resource_kind, fields.scope_key, fields.season_year, fields.status, fields.etag,
        fields.last_fetched_at, fields.expires_at, fields.validator_revision, fields.content_revision, now, payload,
      );
      return (result.rowsWritten ?? 0) > 0;
    }
    if (table === "provider_representations") {
      const fields = identityFields(key, table, value) as Record<string, unknown>;
      const result = this.sqlStorage.exec(
        "INSERT OR IGNORE INTO provider_representations(representation_id, storage_key, resource_id, validator_revision, retrieved_at, etag, payload_digest, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        canonicalResourceIdentity(key, table) + "|v" + fields.validator_revision, key,
        canonicalResourceIdentity(key, table), fields.validator_revision, fields.retrieved_at, fields.etag, fields.payload_digest, payload,
      );
      return (result.rowsWritten ?? 0) > 0;
    }
    if (table === "analytics_records") {
      const fields = identityFields(key, table, value) as Record<string, unknown>;
      const result = this.sqlStorage.exec(
        "INSERT OR IGNORE INTO analytics_records(record_key, scope_key, season_year, publication_kind, revision, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
        key, fields.scope_key, fields.season_year, fields.publication_kind, fields.revision, now, payload,
      );
      return (result.rowsWritten ?? 0) > 0;
    }
    const fields = identityFields(key, table, value) as Record<string, unknown>;
    const result = this.sqlStorage.exec(
      "INSERT OR IGNORE INTO runtime_metadata(record_key, record_kind, scope_key, season_year, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
      key, fields.publication_kind, fields.scope_key, fields.season_year, now, payload,
    );
    return (result.rowsWritten ?? 0) > 0;
  }

  private sqlGet<T>(key: string): T | undefined {
    const sql = this.sqlStorage!;
    const table = classify(key);
    const column = tableKeyColumn(table);
    const canonicalKey = table === "provider_resources" ? canonicalResourceIdentity(key, table)
      : table === "provider_representations" ? canonicalResourceIdentity(key, table) + "|v" + (key.match(/:v(\d+)$/)?.[1] ?? "0")
        : key;
    const row = sql.exec<SqlRecord>(`SELECT payload_json FROM ${table} WHERE ${column} = ?`, canonicalKey).toArray()[0];
    return row ? JSON.parse(row.payload_json) as T : undefined;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (!this.sqlStorage) return this.storage.get<T>(key);
    const value = this.sqlGet<T>(key);
    if (value !== undefined || this.completedMigrationImportedCount() !== null) return value;
    return this.storage.get<T>(key);
  }

  private writeSql(key: string, value: unknown): void {
    const sql = this.sqlStorage!;
    const table = classify(key);
    const payload = parsePayload(value);
    const now = Date.now();
    if (table === "provider_resources") {
      const fields = identityFields(key, table, value) as Record<string, unknown>;
      sql.exec(`INSERT INTO provider_resources(resource_id, storage_key, provider, resource_kind, scope_key, season_year, status, etag, last_fetched_at, expires_at, validator_revision, content_revision, updated_at, payload_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(resource_id) DO UPDATE SET storage_key=excluded.storage_key, provider=excluded.provider, resource_kind=excluded.resource_kind, scope_key=excluded.scope_key, season_year=excluded.season_year, status=excluded.status, etag=excluded.etag, last_fetched_at=excluded.last_fetched_at, expires_at=excluded.expires_at, validator_revision=excluded.validator_revision, content_revision=excluded.content_revision, updated_at=excluded.updated_at, payload_json=excluded.payload_json
        WHERE provider_resources.payload_json <> excluded.payload_json`,
      canonicalResourceIdentity(key, table), key, fields.provider, fields.resource_kind, fields.scope_key, fields.season_year, fields.status, fields.etag,
      fields.last_fetched_at, fields.expires_at, fields.validator_revision, fields.content_revision, now, payload);
      return;
    }
    if (table === "provider_representations") {
      const fields = identityFields(key, table, value) as Record<string, unknown>;
      const resourceId = canonicalResourceIdentity(key, table);
      const representationId = resourceId + "|v" + fields.validator_revision;
      sql.exec(`INSERT OR IGNORE INTO provider_representations(representation_id, storage_key, resource_id, validator_revision, retrieved_at, etag, payload_digest, payload_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      representationId, key, resourceId, fields.validator_revision, fields.retrieved_at, fields.etag, fields.payload_digest, payload);
      return;
    }
    const fields = identityFields(key, table, value) as Record<string, unknown>;
    if (table === "analytics_records") {
      sql.exec(`INSERT INTO analytics_records(record_key, scope_key, season_year, publication_kind, revision, updated_at, payload_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(record_key) DO UPDATE SET scope_key=excluded.scope_key, season_year=excluded.season_year, publication_kind=excluded.publication_kind, revision=excluded.revision, updated_at=excluded.updated_at, payload_json=excluded.payload_json
        WHERE analytics_records.payload_json <> excluded.payload_json`,
      key, fields.scope_key, fields.season_year, fields.publication_kind, fields.revision, now, payload);
      return;
    }
    sql.exec(`INSERT INTO runtime_metadata(record_key, record_kind, scope_key, season_year, updated_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(record_key) DO UPDATE SET record_kind=excluded.record_kind, scope_key=excluded.scope_key, season_year=excluded.season_year, updated_at=excluded.updated_at, payload_json=excluded.payload_json
      WHERE runtime_metadata.payload_json <> excluded.payload_json`,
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
      const rows = this.sqlStorage!.exec<SqlRecord>(`SELECT ${keyColumn} AS record_key, payload_json FROM ${table}${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY ${keyColumn} LIMIT ?`, ...bindings, Math.max(1, Math.min(1000, options.limit ?? 1000))).toArray();
      for (const row of rows) result.set(row.record_key, JSON.parse(row.payload_json) as T);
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
    const canonicalKey = table === "provider_resources" ? canonicalResourceIdentity(key, table)
      : table === "provider_representations" ? canonicalResourceIdentity(key, table) + "|v" + (key.match(/:v(\d+)$/)?.[1] ?? "0")
        : key;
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
