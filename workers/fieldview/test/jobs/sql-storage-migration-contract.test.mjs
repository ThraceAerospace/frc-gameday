import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = await readFile(new URL("../../src/jobs/sql-storage-migration.ts", import.meta.url), "utf8");
const jobs = await readFile(new URL("../../src/jobs/index.ts", import.meta.url), "utf8");
const worker = await readFile(new URL("../../src/index.ts", import.meta.url), "utf8");
const wrangler = await readFile(new URL("../../wrangler.toml", import.meta.url), "utf8");
const sqliteStore = await readFile(new URL("../../src/runtime/sqlite-runtime-store.ts", import.meta.url), "utf8");
const runtimeRouter = await readFile(new URL("../../src/runtime/index.ts", import.meta.url), "utf8");

test("SQL migration enumerates only registered EventRuntime and TeamRuntime identities", () => {
  assert.match(migration, /registry\/runtime-events\//);
  assert.match(migration, /registry\/runtime-teams\//);
  assert.match(migration, /enumerateRegistry\(store, "event"\)/);
  assert.match(migration, /enumerateRegistry\(store, "team"\)/);
  assert.match(migration, /events\.length === 0 \|\| teams\.length === 0/);
  assert.match(migration, /idFromName\(target\.key\)/);
  assert.doesNotMatch(migration, /season-ingest-complete/);
  assert.doesNotMatch(migration, /listAll\(/);
});

test("SQL migration uses bounded batches and durable per-object receipts for retries", () => {
  assert.match(migration, /const BATCH_SIZE = 10/);
  assert.match(migration, /for \(const target of batch\)/);
  assert.doesNotMatch(migration, /mapBounded|CONCURRENCY/);
  assert.match(migration, /retries: \{ limit: 5/);
  assert.match(migration, /\/receipts\/.*target\.kind/);
  assert.match(migration, /if \(prior\) return prior/);
  assert.match(migration, /resumeFromWorkflowId/);
  assert.match(migration, /previousKey = RUN_PREFIX \+ resumeFromWorkflowId/);
  assert.match(migration, /await store\.put\(receiptKey, JSON\.stringify\(previous\)\)/);
  assert.match(migration, /store\.put\(receiptKey, JSON\.stringify\(receipt\)\)/);
  assert.match(migration, /Runtime registry changed during migration/);
  assert.match(migration, /migrate-runtime-batch-/);
  assert.match(migration, /nextCompleted, imported_records: nextImportedRecords/);
  assert.doesNotMatch(migration, /record-sql-storage-migration-progress-/);
});

test("SQL migration calls the existing authenticated object migration route without changing legacy migration semantics", () => {
  assert.match(migration, /\/internal\/admin\/storage\/migrate/);
  assert.match(migration, /Authorization: "Bearer " \+ this\.env\.RUNTIME_ADMIN_TOKEN/);
  assert.match(migration, /payload\.alreadyMigrated/);
  assert.match(migration, /payload\.imported/);
  assert.match(migration, /payload\.migrationMarker !== true/);
  assert.match(migration, /table_counts: verifiedTableCounts/);
  assert.doesNotMatch(migration, /\.delete\(/);
});

test("SQL migration has an explicit admin start confirmation and status endpoint", () => {
  assert.match(jobs, /\/internal\/admin\/storage-migration/);
  assert.match(jobs, /body\?\.confirm !== true/);
  assert.match(jobs, /STORAGE_MIGRATION_WORKFLOW\.create/);
  assert.match(jobs, /resumeFromWorkflowId/);
  assert.match(jobs, /STORAGE_MIGRATION_WORKFLOW\.get\(id\)/);
  assert.match(jobs, /record\?\.status === "completed" \|\| status\.status === "complete"/);
  assert.match(worker, /SqlStorageMigrationWorkflow/);
  assert.match(runtimeRouter, /\/internal\/admin\/storage-migration/);
  assert.match(runtimeRouter, /jobsRequest\(env, new Request\("https:\/\/runtime-workflows\/internal\/admin\/storage-migration"/);
  assert.match(wrangler, /name = "sql-storage-migration"/);
  assert.match(wrangler, /binding = "STORAGE_MIGRATION_WORKFLOW"/);
});

test("object migration replays return the committed import count", () => {
  assert.match(sqliteStore, /completedMigrationImportedCount\(\): number \| null/);
  assert.match(sqliteStore, /if \(priorImportedCount !== null\) return \{ imported: priorImportedCount, alreadyMigrated: true, migrationMarker: true, tableCounts: this\.sqlTableCounts\(\) \}/);
  assert.match(sqliteStore, /imported_record_count/);
  assert.match(sqliteStore, /SELECT COUNT\(\*\) AS count FROM /);
  assert.match(sqliteStore, /migrationMarker: true, tableCounts: this\.sqlTableCounts\(\)/);
});
