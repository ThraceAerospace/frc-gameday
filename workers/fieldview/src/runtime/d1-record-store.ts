export interface D1RecordStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  list<T = unknown>(options?: { prefix?: string; startAfter?: string; endBefore?: string; descending?: boolean; limit?: number }): Promise<Map<string, T>>;
  delete(key: string): Promise<boolean>;
  /** Atomically upsert and delete records in one D1 batch when supported. */
  putMany?(entries: ReadonlyArray<readonly [string, string]>, deletes?: ReadonlyArray<string>): Promise<void>;
}

import type { D1DatabaseLike } from "./cloudflare.ts";

type RecordTable = "discovery_records" | "system_records";

function tableForKey(key: string): RecordTable {
  return key.startsWith("admin/") || key.startsWith("system/") || key.startsWith("workflow/") || key.startsWith("registry/runtime-")
    ? "system_records"
    : "discovery_records";
}

function recordTypeForKey(key: string): string {
  return key.split("/").slice(0, 2).join("/") || "root";
}

/**
 * Return the smallest Unicode string that sorts after every string beginning
 * with prefix. UTF-8 byte order used by SQLite's default BINARY collation
 * preserves Unicode code-point order, so this creates an indexable range.
 * Undefined is only possible for a prefix made entirely of U+10FFFF.
 */
function prefixSuccessor(prefix: string): string | undefined {
  const points = Array.from(prefix, (character) => character.codePointAt(0)!);
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index] < 0x10ffff) {
      let next = points[index] + 1;
      if (next >= 0xd800 && next <= 0xdfff) next = 0xe000;
      return String.fromCodePoint(...points.slice(0, index), next);
    }
  }
  return undefined;
}

/** Shared implementation for one of the two logical record repositories. */
class D1RecordRepository implements D1RecordStorage {
  private readonly db: D1DatabaseLike;
  private readonly table: RecordTable;

  constructor(db: D1DatabaseLike, table: RecordTable) {
    this.db = db;
    this.table = table;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const row = await this.db.prepare(`SELECT value_json FROM ${this.table} WHERE record_key = ?`)
      .bind(key).first<{ value_json: string }>();
    return row ? row.value_json as unknown as T : undefined;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    const serialized = String(value);
    JSON.parse(serialized);
    const now = Date.now();
    await this.db.prepare(`INSERT INTO ${this.table} (record_key, record_type, value_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(record_key) DO UPDATE SET
        record_type = excluded.record_type,
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
      WHERE value_json <> excluded.value_json OR record_type <> excluded.record_type`)
      .bind(key, recordTypeForKey(key), serialized, now, now).run();
  }

  async list<T = unknown>(options: { prefix?: string; startAfter?: string; endBefore?: string; descending?: boolean; limit?: number } = {}): Promise<Map<string, T>> {
    const prefix = options.prefix ?? "";
    const limit = Math.max(1, Math.min(1001, options.limit ?? 1000));
    const cursor = options.startAfter ?? "";
    const endBefore = options.endBefore;
    const order = options.descending ? "DESC" : "ASC";
    const upperBound = prefix ? prefixSuccessor(prefix) : undefined;
    const query = prefix && upperBound && endBefore
      ? `SELECT record_key, value_json FROM ${this.table}
        WHERE record_key >= ? AND record_key < ? AND record_key < ? AND record_key > ?
        ORDER BY record_key ${order} LIMIT ?`
      : upperBound
        ? `SELECT record_key, value_json FROM ${this.table}
          WHERE record_key >= ? AND record_key < ? AND record_key > ?
          ORDER BY record_key ${order} LIMIT ?`
        : prefix && endBefore
          ? `SELECT record_key, value_json FROM ${this.table}
            WHERE record_key >= ? AND record_key < ? AND record_key > ?
            ORDER BY record_key ${order} LIMIT ?`
          : prefix
            ? `SELECT record_key, value_json FROM ${this.table}
              WHERE record_key >= ? AND record_key > ?
              ORDER BY record_key ${order} LIMIT ?`
            : endBefore
              ? `SELECT record_key, value_json FROM ${this.table}
                WHERE record_key < ? AND record_key > ?
                ORDER BY record_key ${order} LIMIT ?`
              : `SELECT record_key, value_json FROM ${this.table}
                WHERE record_key > ?
                ORDER BY record_key ${order} LIMIT ?`;
    const statement = this.db.prepare(query);
    const bound = prefix && upperBound && endBefore
      ? statement.bind(prefix, upperBound, endBefore, cursor, limit)
      : upperBound
        ? statement.bind(prefix, upperBound, cursor, limit)
        : prefix && endBefore
          ? statement.bind(prefix, endBefore, cursor, limit)
          : prefix
            ? statement.bind(prefix, cursor, limit)
            : endBefore
              ? statement.bind(endBefore, cursor, limit)
              : statement.bind(cursor, limit);
    const result = await bound.all<{ record_key: string; value_json: string }>();
    return new Map<string, T>((result.results ?? []).map((row: { record_key: string; value_json: string }): [string, T] => [row.record_key, row.value_json as unknown as T]));
  }

  async delete(key: string): Promise<boolean> {
    const result = await this.db.prepare(`DELETE FROM ${this.table} WHERE record_key = ?`).bind(key).run();
    return (result.meta?.changes ?? 0) > 0;
  }
}

/** Discovery-owned records, backed by the discovery_records table. */
export class DiscoveryRecordsRepository extends D1RecordRepository {
  constructor(db: D1DatabaseLike) { super(db, "discovery_records"); }
}

/** Workflow and operational records, backed by the system_records table. */
export class SystemRecordsRepository extends D1RecordRepository {
  constructor(db: D1DatabaseLike) { super(db, "system_records"); }
}

/**
 * D1 record router for the discovery service's two explicit record domains.
 * Discovery and operational keys are stored in their owning logical tables.
 */
export class D1RecordStore implements D1RecordStorage {
  private readonly db: D1DatabaseLike;
  private readonly discovery: DiscoveryRecordsRepository;
  private readonly system: SystemRecordsRepository;

  constructor(db: D1DatabaseLike) {
    this.db = db;
    this.discovery = new DiscoveryRecordsRepository(db);
    this.system = new SystemRecordsRepository(db);
  }

  private repository(key: string): D1RecordStorage {
    return tableForKey(key) === "system_records" ? this.system : this.discovery;
  }

  get<T = unknown>(key: string): Promise<T | undefined> { return this.repository(key).get<T>(key); }
  put<T = unknown>(key: string, value: T): Promise<void> { return this.repository(key).put(key, value); }

  async putMany(entries: ReadonlyArray<readonly [string, string]>, deletes: ReadonlyArray<string> = []): Promise<void> {
    const statements = entries.map(([key, value]) => {
      JSON.parse(value);
      const table = tableForKey(key);
      const now = Date.now();
      return this.db.prepare(`INSERT INTO ${table} (record_key, record_type, value_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(record_key) DO UPDATE SET
          record_type = excluded.record_type,
          value_json = excluded.value_json,
          updated_at = excluded.updated_at
        WHERE value_json <> excluded.value_json OR record_type <> excluded.record_type`)
        .bind(key, recordTypeForKey(key), value, now, now);
    });
    for (const key of deletes) {
      const table = tableForKey(key);
      statements.push(this.db.prepare(`DELETE FROM ${table} WHERE record_key = ?`).bind(key));
    }
    if (statements.length) await this.db.batch(statements);
  }

  delete(key: string): Promise<boolean> { return this.repository(key).delete(key); }

  async list<T = unknown>(options: { prefix?: string; startAfter?: string; endBefore?: string; descending?: boolean; limit?: number } = {}): Promise<Map<string, T>> {
    const prefix = options.prefix ?? "";
    if (prefix) return this.repository(prefix).list<T>(options);
    const [discovery, system] = await Promise.all([
      this.discovery.list<T>(options), this.system.list<T>(options),
    ]);
    const merged: Array<[string, T]> = [...discovery.entries(), ...system.entries()]
      .sort(([a], [b]) => options.descending ? b.localeCompare(a) : a.localeCompare(b));
    return new Map<string, T>(merged.slice(0, Math.max(1, options.limit ?? 1000)));
  }
}
