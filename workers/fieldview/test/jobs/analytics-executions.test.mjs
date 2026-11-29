import assert from "node:assert/strict";
import test from "node:test";
import { AnalyticsExecutionRepository } from "../../src/jobs/analytics-executions.ts";

function createStorage() {
  const records = new Map();
  const gets = [];
  const lists = [];
  return {
    records,
    gets,
    lists,
    async get(key) { gets.push(key); return records.get(key); },
    async put(key, value) { records.set(key, value); },
    async delete(key) { return records.delete(key); },
    async putMany(entries, deletes = []) {
      const next = new Map(records);
      for (const key of deletes) next.delete(key);
      for (const [key, value] of entries) next.set(key, value);
      records.clear();
      for (const [key, value] of next) records.set(key, value);
    },
    async list({ prefix = "", endBefore, limit = 1000 } = {}) {
      lists.push({ prefix, endBefore, limit });
      return new Map([...records.entries()]
        .filter(([key]) => key.startsWith(prefix) && (!endBefore || key < endBefore))
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, limit));
    },
  };
}

function input(overrides = {}) {
  return {
    executionId: "2026cthar-1700000000000",
    eventKey: "2026cthar",
    retryKey: "1700000000000",
    workflowId: "event-analytics-2026cthar-1700000000000",
    affectedTeamKeys: null,
    requestedAt: 1700000000000,
    attempt: 0,
    now: 1700000001000,
    ...overrides,
  };
}

const recoveryKeys = (storage) => [...storage.records.keys()]
  .filter((key) => key.startsWith("system/analytics-execution-recovery/"));

test("analytics execution repository writes the running ledger and recovery index together", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  const record = await repository.start(input());
  assert.equal(record.status, "running");
  assert.equal(record.workflow_id, "event-analytics-2026cthar-1700000000000");
  assert.equal(record.started_at, 1700000001000);
  assert.ok(storage.records.has("system/analytics-executions/2026cthar-1700000000000.json"));
  assert.equal(recoveryKeys(storage).length, 1);
  assert.deepEqual(await repository.list(), [record]);
});

test("analytics execution retries retain a stable logical identity and replace the recovery index key", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  await repository.start(input());
  const initialIndexKey = recoveryKeys(storage)[0];
  await repository.fail("2026cthar-1700000000000", new Error("provider unavailable"), undefined, 1700000002000);
  const failed = await repository.get("2026cthar-1700000000000");
  assert.equal(failed.status, "failed");
  assert.equal(failed.next_retry_at, 1700000302000);
  assert.equal(failed.error_class, "Error");
  assert.equal(recoveryKeys(storage).length, 1);
  assert.notEqual(recoveryKeys(storage)[0], initialIndexKey);

  await repository.retryScheduled(
    "2026cthar-1700000000000",
    "event-analytics-2026cthar-1700000000000-retry-1",
    "event-analytics-2026cthar-1700000000000",
    1700000302000,
  );
  const scheduled = await repository.get("2026cthar-1700000000000");
  assert.equal(scheduled.status, "retry_scheduled");
  assert.equal(scheduled.retry_workflow_id, "event-analytics-2026cthar-1700000000000-retry-1");
  assert.equal(recoveryKeys(storage).length, 1);

  await repository.start(input({
    workflowId: "event-analytics-2026cthar-1700000000000-retry-1",
    attempt: 1,
    now: 1700000303000,
  }));
  const retry = await repository.get("2026cthar-1700000000000");
  assert.equal(retry.attempt, 1);
  assert.equal(retry.started_at, 1700000001000);
  assert.equal(retry.workflow_id, "event-analytics-2026cthar-1700000000000-retry-1");
  assert.equal(recoveryKeys(storage).length, 1);
});

test("stale Workflow attempts cannot overwrite the current attempt or terminal result", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  await repository.start(input());
  await repository.start(input({
    workflowId: "retry-1",
    attempt: 1,
    now: 1700000300000,
  }));
  await repository.fail("2026cthar-1700000000000", new Error("late parent failure"),
    "event-analytics-2026cthar-1700000000000", 1700000301000);
  let record = await repository.get("2026cthar-1700000000000");
  assert.equal(record.workflow_id, "retry-1");
  assert.equal(record.status, "running");

  await repository.complete("2026cthar-1700000000000", {
    registered_team_count: 40,
    recalculated_team_count: 38,
  }, 12, "retry-1", 1700000302000);
  await repository.fail("2026cthar-1700000000000", new Error("late failure"), "retry-1", 1700000303000);
  record = await repository.get("2026cthar-1700000000000");
  assert.equal(record.status, "completed");
  assert.equal(record.source_revision, 12);
  assert.deepEqual(record.outcome, { registered_team_count: 40, recalculated_team_count: 38 });
  assert.equal(recoveryKeys(storage).length, 0);
  assert.deepEqual(await repository.list(), []);
  assert.ok(storage.records.has("system/analytics-executions/2026cthar-1700000000000.json"));
});

test("final failed attempts leave the recovery index while active executions remain bounded", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  await repository.start(input({ executionId: "a", eventKey: "2026a", retryKey: "a", attempt: 2 }));
  await repository.fail("a", new Error("terminal"), undefined, 1700000002000);
  const terminal = await repository.get("a");
  assert.equal(terminal.status, "failed");
  assert.equal(terminal.completed_at, 1700000002000);
  assert.equal(terminal.next_retry_at, undefined);
  assert.equal(recoveryKeys(storage).length, 0);

  await repository.start(input({ executionId: "b", eventKey: "2026b", retryKey: "b", now: 1700000003000 }));
  assert.equal((await repository.list(1)).length, 1);
  assert.equal((await repository.list(1))[0].execution_id, "b");
  assert.ok(storage.records.has("system/analytics-executions/a.json"));
});

test("failed atomic batch leaves both the ledger and recovery index unchanged", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  storage.putMany = async () => { throw new Error("D1 batch failed"); };
  await assert.rejects(repository.start(input()), /D1 batch failed/);
  assert.equal(storage.records.size, 0);
});

test("analytics execution recovery reads exclude future-due index entries in D1", async () => {
  const storage = createStorage();
  const repository = new AnalyticsExecutionRepository(storage);
  const now = 1700000000000;

  await repository.start(input({
    executionId: "due",
    eventKey: "2026due",
    retryKey: "due",
    workflowId: "due-workflow",
    now: now - 20 * 60_000,
  }));
  await repository.start(input({
    executionId: "future",
    eventKey: "2026future",
    retryKey: "future",
    workflowId: "future-workflow",
    now: now - 5 * 60_000,
  }));

  storage.gets.length = 0;
  const records = await repository.list(1000, now);

  assert.deepEqual(records.map((record) => record.execution_id), ["due"]);
  assert.deepEqual(storage.gets, [AnalyticsExecutionRepository.key("due")]);
  assert.equal(storage.lists.length, 1);
  assert.equal(storage.lists[0].endBefore,
    "system/analytics-execution-recovery/0001700000000001/");
});
