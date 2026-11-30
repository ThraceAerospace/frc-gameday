import assert from "node:assert/strict";
import test from "node:test";
import {
  commitEventAnalyticsRecoveryRegistryCursor,
  loadEventAnalyticsRecoveryRegistry,
} from "../../src/jobs/event-analytics-recovery-registry.ts";

function createStore(keys) {
  const records = new Map();
  const calls = [];
  const writes = [];
  return {
    records,
    calls,
    writes,
    async get(key) {
      const value = records.get(key);
      return value === undefined ? null : JSON.parse(value);
    },
    async put(key, value) {
      writes.push(key);
      records.set(key, value);
    },
    async list({ prefix = "", cursor, limit = 1000 } = {}) {
      calls.push({ prefix, cursor, limit });
      const all = keys.filter((key) => key.startsWith(prefix) && (!cursor || key > cursor)).sort();
      const page = all.slice(0, limit);
      return {
        keys: page,
        truncated: all.length > limit,
        ...(all.length > limit && page.length ? { cursor: page[page.length - 1] } : {}),
      };
    },
  };
}

const cursorKey = "system/event-analytics-recovery-cursors/2026.json";

test("event analytics recovery registry advances bounded pages and wraps at the end", async () => {
  const keys = Array.from({ length: 5 }, (_, index) =>
    "registry/runtime-events/2026event" + index + ".json");
  const store = createStore(keys);

  const first = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.deepEqual(first.keys, keys.slice(0, 2));
  assert.equal(first.hasMore, true);
  assert.equal(store.records.has(cursorKey), false);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, first.previousCursor, first.nextCursor);

  const second = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.deepEqual(second.keys, keys.slice(2, 4));
  assert.equal(second.hasMore, true);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, second.previousCursor, second.nextCursor);

  const third = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.deepEqual(third.keys, keys.slice(4));
  assert.equal(third.hasMore, false);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, third.previousCursor, third.nextCursor);

  const wrapped = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.deepEqual(wrapped.keys, keys.slice(0, 2));
  assert.equal(wrapped.hasMore, true);
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, null);
  assert.equal(store.calls.length, 4);
  assert.equal(store.writes.length, 3);
  assert.ok(store.calls.every((call) => call.limit === 2));
});

test("event analytics recovery registry resets a stale cursor without losing the first page", async () => {
  const keys = [
    "registry/runtime-events/2026event-a.json",
    "registry/runtime-events/2026event-b.json",
  ];
  const store = createStore(keys);
  const staleCursor = "registry/runtime-events/2026zzz.json";
  store.records.set(cursorKey, JSON.stringify({ year: 2026, cursor: staleCursor }));

  const page = await loadEventAnalyticsRecoveryRegistry(store, 2026, 1);
  assert.deepEqual(page.keys, keys.slice(0, 1));
  assert.equal(store.calls.length, 2);
  assert.equal(store.calls[0].cursor, staleCursor);
  assert.equal(store.calls[1].cursor, undefined);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, page.previousCursor, page.nextCursor);
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, keys[0]);
});

test("event analytics recovery registry clears a stale cursor when the registry is empty", async () => {
  const store = createStore([]);
  const staleCursor = "registry/runtime-events/2026removed.json";
  store.records.set(cursorKey, JSON.stringify({ year: 2026, cursor: staleCursor }));

  const page = await loadEventAnalyticsRecoveryRegistry(store, 2026, 1);
  assert.deepEqual(page.keys, []);
  assert.equal(page.previousCursor, staleCursor);
  assert.equal(page.nextCursor, null);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, page.previousCursor, page.nextCursor);
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, null);
  assert.equal(store.calls.length, 2);
});

test("event analytics recovery registry does not write a cursor for a single-page registry", async () => {
  const store = createStore([
    "registry/runtime-events/2026event-a.json",
    "registry/runtime-events/2026event-b.json",
  ]);

  const first = await loadEventAnalyticsRecoveryRegistry(store, 2026, 5);
  assert.equal(first.keys.length, 2);
  assert.equal(first.hasMore, false);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, first.previousCursor, first.nextCursor);
  assert.equal(store.records.size, 0);
  assert.equal(store.writes.length, 0);
});

test("a failed page is safe to retry because loading alone does not advance the cursor", async () => {
  const keys = Array.from({ length: 3 }, (_, index) =>
    "registry/runtime-events/2026event" + index + ".json");
  const store = createStore(keys);

  const page = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.equal(page.keys.length, 2);
  // The coordinator intentionally skips commit when any analytics-state check fails.
  const retry = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  assert.deepEqual(retry.keys, page.keys);
  assert.equal(store.records.has(cursorKey), false);
});

test("a stale concurrent page cannot move the cursor backwards", async () => {
  const keys = Array.from({ length: 5 }, (_, index) =>
    "registry/runtime-events/2026event" + index + ".json");
  const store = createStore(keys);
  const first = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, first.previousCursor, first.nextCursor);

  const second = await loadEventAnalyticsRecoveryRegistry(store, 2026, 2);
  await commitEventAnalyticsRecoveryRegistryCursor(store, 2026, second.previousCursor, second.nextCursor);
  const staleCommit = await commitEventAnalyticsRecoveryRegistryCursor(
    store, 2026, first.previousCursor, first.nextCursor,
  );

  assert.equal(staleCommit, undefined);
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, second.nextCursor);
});
