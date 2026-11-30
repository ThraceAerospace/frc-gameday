import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPollResponse, applyWebhookUpdate, createEndpointState, createPollRequestSnapshot,
} from "../../src/runtime/endpoint-state.ts";

const replace = (_current, incoming) => incoming;

test("captures endpoint ETag and revision for a conditional poll", () => {
  const initial = createEndpointState("/event/2026test/matches");
  const first = createPollRequestSnapshot(initial);
  const stored = applyPollResponse(initial, first,
    { status: "modified", data: ["qm1"], etag: '"v1"', expiresAt: 200 }, 100, replace);
  assert.equal(stored.etag, '"v1"');
  assert.deepEqual(createPollRequestSnapshot(stored),
    { revision: 1, validatorRevision: 1, ifNoneMatch: '"v1"' });
});

test("304 is a strict no-op for endpoint state", () => {
  const initial = { ...createEndpointState("/event/2026test/matches"),
    data: ["qm1"], providerData: ["qm1"], etag: '"v1"', lastFetchedAt: 100, expiresAt: 200, revision: 4, validatorRevision: 1 };
  const next = applyPollResponse(initial, createPollRequestSnapshot(initial),
    { status: "not-modified", expiresAt: 500 }, 300, replace);
  assert.deepEqual(next, initial);
  assert.equal(next.data, initial.data);
  assert.equal(next.providerData, initial.providerData);
  assert.equal(next.etag, '"v1"');
  assert.equal(next.lastFetchedAt, 100);
  assert.equal(next.expiresAt, 200);
  assert.equal(next.revision, 4);
  assert.equal(next.lastAttemptAt, null);
});

test("200 witho¶»§q«^