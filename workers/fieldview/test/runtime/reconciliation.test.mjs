import assert from "node:assert/strict";
import test from "node:test";
import {
  reconcilePolledEndpoint,
  reconcileWebhookEndpoint,
} from "../../src/runtime/reconciliation.ts";

test("poll reconciliation retains completed results when TBA returns a regressed match", () => {
  const endpoint = "/event/2026test/matches";
  const completed = {
    key: "2026test_qm1",
    actual_time: 100,
    alliances: { red: { score: 120 }, blue: { score: 90 } },
  };
  const result = reconcilePolledEndpoint(endpoint, [completed], [
    { key: "2026test_qm1", actual_time: null, alliances: { red: { score: -1 }, blue: { score: -1 } } },
    { key: "2026test_qm2", actual_time: null },
  ]);
  assert.equal(result[0], completed);
  assert.equal(result[1].key, "2026test_qm2");
});

test("successful match poll removes matches omitted from the complete provider collection", () => {
  const result = reconcilePolledEndpoint("/event/2026test/matches",
    [{ key: "qm1" }, { key: "qm2" }],
    [{ key: "qm1", actual_time: 10 }]);
  assert.deepEqual(result.map((match) => match.key), ["qm1"]);
});

test("non-match endpoint payloads pass through unchanged", () => {
  const fetched = { name: "Event", event_code: "test" };
  assert.equal(reconcilePolledEndpoint("/event/2026test", { old: true }, fetched), fetched);
});

test("match webhook patches the matching provider record without dropping other records", () => {
  const previous = { key: "qm1", alliances: { red: { score: -1 } }, time: 10 };
  const othe¶»§q«^