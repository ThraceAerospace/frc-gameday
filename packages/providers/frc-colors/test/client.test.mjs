import assert from "node:assert/strict";
import test from "node:test";
import { FRCColorsApiClient } from "../src/client.ts";

test("named FRC Colors operations construct routes and preserve conditional raw responses", async () => {
  let captured;
  const logs = [];
  const response = new Response(null, { status: 304, headers: { ETag: '"colors-v1"' } });
  const client = new FRCColorsApiClient({
    baseUrl: "https://colors.example.test/v1/",
    fetch: async (url, init) => { captured = { url, init }; return response; },
    logger: (entry) => logs.push(entry),
  });
  const result = await client.getTeam(3461, '"colors-v0"');
  assert.equal(result, response);
  assert.equal(captured.url, "https://colors.example.test/v1/team/3461");
  assert.equal(new Headers(captured.init.headers).get("If-None-Match"), '"colors-v0"');
  assert.equal(captured.init.cache, "no-store");
  assert.equal(logs[0].operation, "getTeam");
  assert.equal(logs[0].result, "not-modified");
});

test("FRC Colors logs and rethrows network errors", async () => {
  const failure = new TypeError("connection reset"), logs = [];
  const client = new FRCColorsApiClient({ fetch: async () => { throw failure; }, logger: (entry) => logs.push(entry) });
  await assert.rejects(client.getEvent("2026test"), (error) => error === failure);
  assert.equal(logs[0].result, "network-error");
});
