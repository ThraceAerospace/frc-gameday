import assert from "node:assert/strict";
import test from "node:test";
import { TBAApiClient } from "../src/client.ts";

test("named TBA operations construct routes, send ETags, and preserve raw responses", async () => {
  let captured;
  const logs = [];
  const response = new Response(null, { status: 304, headers: { ETag: '"v2"' } });
  const client = new TBAApiClient({
    apiKey: "test-key",
    baseUrl: "https://tba.example.test/api/v3/",
    fetch: async (url, init) => { captured = { url, init }; return response; },
    logger: (entry) => logs.push(entry),
  });
  const result = await client.getEventMatches("2026test", '"v1"');
  assert.equal(result, response);
  assert.equal(captured.url, "https://tba.example.test/api/v3/event/2026test/matches");
  const headers = new Headers(captured.init.headers);
  assert.equal(headers.get("X-TBA-Auth-Key"), "test-key");
  assert.equal(headers.get("If-None-Match"), '"v1"');
  assert.equal(captured.init.cache, "no-store");
  assert.equal(logs.length, 1);
  assert.deepEqual({ provider: logs[0].provider, operation: logs[0].operation, status: logs[0].status, conditional: logs[0].conditional, result: logs[0].result },
    { provider: "tba", operation: "getEventMatches", status: 304, conditional: true, result: "not-modified" });
});

test("TBA named operations enforce canonical team keys", async () => {
  let requested;
  const client = new TBAApiClient({ apiKey: "key", baseUrl: "https://tba.example.test/api/v3", fetch: async (url) => { requested = url; return new Response("{}"); } });
  await client.getTeam("frc3461");
  assert.match(requested, /\/team\/frc3461$/);
  assert.throws(() => TBAApiClient.teamPath(" 3461"), /non-empty/);
});

test("TBA logs and rethrows network errors", async () => {
  const failure = new TypeError("connection reset"), logs = [];
  const client = new TBAApiClient({ apiKey: "key", baseUrl: "https://tba.example.test/api/v3", fetch: async () => { throw failure; }, logger: (entry) => logs.push(entry) });
  await assert.rejects(client.getStatus(), (error) => error === failure);
  assert.equal(logs[0].result, "network-error");
  assert.equal(logs[0].status, null);
});

test("requires an explicit valid TBA base URL before any fetch", () => {
  let called = false;
  const fetch = async () => { called = true; return new Response(); };
  assert.throws(() => new TBAApiClient({ apiKey: "key", fetch }), /TBA_API_BASE_URL is required/);
  assert.throws(() => new TBAApiClient({ apiKey: "key", baseUrl: "not a URL", fetch }), /valid absolute URL/);
  assert.throws(() => new TBAApiClient({ apiKey: "key", baseUrl: "file:///tmp", fetch }), /http or https/);
  assert.equal(called, false);
});
