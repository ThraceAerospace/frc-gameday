import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = await readFile(new URL("../../src/jobs/sql-storage-migration.ts", import.meta.url), "utf8");
const migrationQueue = await readFile(new URL("../../src/jobs/sql-storage-migration-queue.ts", import.meta.url), "utf8");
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
  assert.match(migrationQueue, /idFromName\(target\.key\)/);
  assert.doesNotMatch(migration, /season-ingest-complete/);
  assert.doesNotMatch(migrationQueue, /listAll\(/);
});

test("SQL migration dispatches bounded batches through Queue and waits for consumer completions", async () => {
  assert.match(migrationQueue, /SQL_MIGRATION_TARGETS_PER_MESSAGE = 25/);
  assert.match(migration, /SQL_MIGRATION_TARGETS_PER_MESSAGE/);
  assert.match(migration, /sendBatch/);
  assert.match(migration, /waitForEvent/);
  assert.match(migration, /enqueue-sql-storage-migration-batches/);
  assert.doesNotMatch(migration, /stub\.fetch|idFromName\(target\.key\)/);
  assert.match(migrationQueue, /for \(const target of payload\.targets\)/);
  assert.match(migrationQueue, /message\.retry/);
  assert.match(migrationQueue, /resume_from_workflow_id/);
  assert.match(migrationQueue, /DO_ROWS_WRITTEN_QUOTA/);
  assert.match(migrationQueue, /secondsUntilUtcQuotaReset/);
  assert.match(migrationQueue, /QUOTA_PAUSE_KEY/);
  assert.match(migrationQueue, /activeQuotaPause/);
  assert.match(migrationQueue, /MAX_TRANSIENT_DELIVERIES = 6/);
  assert.match(migrationQueue, /message\.attempts >= MAX_TRANSIENT_DELIVERIES/);
  assert.match(migration, /timeout: "30 days"/);
  assert.match(migrationQueue, /\/receipts\/.*target\.kind/);
  assert.match(migrationQueue, /sendEvent\(\{ type: message\.event_type/);
  assert.match(migrationQueue, /workflow\.status\(\)/);
  assert.match(migrationQueue, /terminal Workflow/);
  const workflowTypes = await readFile(new URL("../../src/jobs/types.d.ts", import.meta.url), "utf8");
  assert.match(workflowTypes, /sendEvent\(event:/);
  assert.match(migrationQueue, /fieldview-sql-storage-migration-dlq/);
  assert.match(migration, /Runtime registry changed during migration/);
  assert.match(migration, /receiptIdentities/);
});

test("Queue consumer calls the existing authenticated object migration route without changing legacy migration semantics", () => {
  assert.match(migrationQueue, /\/internal\/admin\/storage\/migrate/);
  assert.match(migrationQueue, /Authorization: "Bearer " \+ env\.RUNTIME_ADMIN_TOKEN/);
  assert.match(migrationQueue, /payload\.alreadyMigrated/);
  assert.match(migrationQueue, /payload\.imported/);
  assert.match(migrationQueue, /payload\.migrationMarker !== true/);
  assert.match(migration, /table_counts: verifiedTableCounts/);
  assert.doesNotMatch(migrationQueue, /\.delete\(/);
});

test("SQL migration has an explicit admin start confirmation and status endpoint", () => {
  assert.match(jobs, /\/internal\/admin\/storage-migration/);
  assert.match(jobs, /body\?\.confirm !== true/);
  assert.match(jobs, /STORAGE_MIGRATION_WORKFLOW\.create/);
  assert.match(jobs, /resumeFromWorkflowId/);
  assert.match(jobs, /STORAGE_MIGRATION_WORKFLOW\.get\(id\)/);
  assert.match(jobs, /record\?\.status === "completed" \|\| status\.status === "complete"/);
  assert.match(jobs, /consumeSqlStorageMigrationQueue/);
  assert.match(worker, /SqlStorageMigrationWorkflow/);
  assert.match(runtimeRouter, /\/internal\/admin\/storage-migration/);
  assert.match(runtimeRouter, /jobsRequest\(env, new Request\("https:\/\/runtime-workflows\/internal\/admin\/storage-migration"/);
  assert.match(wrangler, /name = "sql-storage-migration"/);
  assert.match(wrangler, /binding = "STORAGE_MIGRATION_WORKFLOW"/);
  assert.match(wrangler, /binding = "SQL_STORAGE_MIGRATION_QUEUE"/);
  assert.match(wrangler, /queue = "fieldview-sql-storage-migration"/);
});

test("object migration replays return the committed import count", () => {
  assert.match(sqliteStore, /completedMigrationImportedCount\(\): number \| null/);
  assert.match(sqliteStore, /if \(priorImportedCount !== null\) return \{ imported: priorImportedCount, alreadyMigrated: true, migrationMarker: true, tableCounts: this\.sqlTableCounts\(\) \}/);
  assert.match(sqliteStore, /imported_record_count/);
  assert.match(sqliteStore, /SELECT COUNT\(\*\) AS count FROM /);
  assert.match(sqliteStore, /migrationMarker: true, tableCounts: this\.sqlTableCounts\(\)/);
});
