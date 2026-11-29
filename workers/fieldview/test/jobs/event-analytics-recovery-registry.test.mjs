import assert from "node:assert/strict";
import test from "node:test";
import { loadEventAnalyticsRecoveryRegistry } from "../../src/jobs/event-analytics-recovery-registry.ts";

function createStore(keys) {
  const records = new Map();
  const calls = [];
  return {
    records,
    calls,
    async get(key) {
      const value = records.get(key);
      return value === undefined ? null : JSON.parse(value);
    },
    async put(key, value) {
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

test("event analytics recovery registry advances a bounded cursor and wraps at the end", async () => {
  const keys = Array.from({ length: 5 }, (_, index) =>
    "registry/runtime-events/2026event" + index + ".json");
  const store = createStore(keys);
  const read = () => loadEventAnalyticsRecoveryRegistry(store, 2026, 2);

  const first = await read();
  assert.deepEqual(first.keys, keys.slice(0, 2));
  assert.equal(first.hasMore, true);
  const second = await read();
  assert.deepEqual(second.keys, keys.slice(2, 4));
  assert.equal(second.hasMore, true);
  const third = await read();
  assert.deepEqual(third.keys, keys.slice(4));
  assert.equal(third.hasMore, false);
  const wrapped = await read();
  assert.deepEqual(wrapped.keys, keys.slice(0, 2));
  assert.equal(wrapped.hasMore, true);

  const cursorKey = "system/event-analytics-recovery-cursors/2026.json";
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, keys[1]);
  assert.equal(store.calls.length, 4);
  assert.ok(store.calls.every((call) => call.limit === 2));
});

test("event analytics recovery registry resets a stale cursor without losing the first page", async () => {
  const keys = [
    "registry/runtime-events/2026event-a.json",
    "registry/runtime-events/2026event-b.json",
  ];
  const store = createStore(keys);
  const cursorKey = "system/event-analytics-recovery-cursors/2026.json";
  store.records.set(cursorKey, JSON.stringify({
    year: 2026,
    cursor: "registry/runtime-events/2026zzz.json",
  }));

  assert.deepEqual((await loadEventAnalyticsRecoveryRegistry(store, 2026, 1)).keys, keys.slice(0, 1));
  assert.equal(store.calls.length, 2);
  assert.equal(store.calls[0].cursor, "registry/runtime-events/2026zzz.json");
  assert.equal(store.calls[1].cursor, undefined);
});

test("event analytics recovery registry clears a stale cursor when the registry is empty", async () => {
  const store = createStore([]);
  const cursorKey = "system/event-analytics-recovery-cursors/2026.json";
  store.records.set(cursorKey, JSON.stringify({
    year: 2026,
    cursor: "registry/runtime-events/2026removed.json",
    updated_at: 500,
  }));

  assert.deepEqual((await loadEventAnalyticsRecoveryRegistry(store, 2026, 1)).keys, []);
  assert.equal(JSON.parse(store.records.get(cursorKey)).cursor, null);
  assert.equal(store.calls.length, 2);
});

test("event analytics recovery registry does not write a cursor for a single-page registry", async () => {
  const store = createStore([
    "registry/runtime-events/2026event-a.json",
    "registry/runtime-events/2026event-b.json",
  ]);

  assert.equal((await loadEventAnalyticsRecoveryRegistry(store, 2026, 5)).keys.length, 2);
  assert.equal((await loadEventAnalyticsRecoveryRegistry(store, 2026, 5)).keys.length, 2);
  assert.equal(store.records.size, 0);
});
