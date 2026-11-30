import assert from "node:assert/strict";
import test from "node:test";
import { EventRuntime, eventResourceEndpoints, hasStaleTeamAnalyticsPublication } from "../../src/runtime/event-runtime.ts";
import { STATBOTICS_ENDPOINTS } from "../../../../packages/providers/statbotics/src/endpoints.ts";
import { TBA_ENDPOINTS } from "../../../../packages/providers/tba/src/endpoints.ts";

class MemoryStorage {
  values = new Map();

  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, value); }
  async list({ prefix = "" } = {}) {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)));
  }
  async delete(key) { return this.values.delete(key); }

  transactionTail = Promise.resolve();
  async transaction(callback) {
    const previous = this.transactionTail;
    let release;
    this.transactionTail = new Promise((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); }
    finally { release(); }
  }
}

test("EventRuntime rejects analytics publications that regress team or comparison revisions", () => {
  const result = {
    team_key: "frc3461",
    team_source_revision: 8,
    team_event_revision: 12,
    comparison_input_updated_at: 500,
  };
  assert.equal(hasStaleTeamAnalyticsPublication(
    [result], new Map([["team-state-revision:frc3461", 9]]), new Map(), 400,
  ), true, "a newer TeamState revision makes the result stale");
  assert.equal(hasStaleTeamAnalyticsPu¶»§q«^