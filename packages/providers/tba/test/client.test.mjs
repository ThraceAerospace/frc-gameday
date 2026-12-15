import assert from "node:assert/strict";
import test from "node:test";

import { TBAApiClient } from "../src/client.ts";

test("adds TBA authentication while preserving caller headers", async () => {
  let request;
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://www.thebluealliance.com/api/v3",
    fetch: async (input, init) => {
      request = { input, init };
      return new Response("{}", { status: 200 });
    },
  });

  const response = await client.request("/event/2026test");

  assert.equal(response.status, 200);
  assert.equal(request.input, "https://www.thebluealliance.com/api/v3/event/2026test");
  const headers = new Headers(request.init.headers);
  assert.equal(headers.get("X-TBA-Auth-Key"), "test-api-key");
  assert.equal(request.init.cache, "no-store");
});

test("preserves conditional request headers", async () => {
  let requestHeaders;
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://www.thebluealliance.com/api/v3",
    fetch: async (_input, init) => {
      requestHeaders = new Headers(init.headers);
      return new Response(null, { status: 304 });
    },
  });

  const response = await client.request("/match/2026test_qm1", {
    headers: { "If-None-Match": '"cached-version"' },
  });

  assert.equal(response.status, 304);
  assert.equal(requestHeaders.get("If-None-Match"), '"cached-version"');
  assert.equal(requestHeaders.get("X-TBA-Auth-Key"), "test-api-key");
});

test("supports an injected base URL and fetch implementation", async () => {
  let requestedUrl;
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://tba.example.test/api/v3///",
    fetch: async (input) => {
      requestedUrl = input;
      return new Response("{}", { status: 200 });
    },
  });

  await client.request("/team/frc3461");
  assert.equal(requestedUrl, "https://tba.example.test/api/v3/team/frc3461");
});

test("rejects absolute and non-provider-relative endpoints", async () => {
  let fetchCalled = false;
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://www.thebluealliance.com/api/v3",
    fetch: async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    },
  });

  assert.throws(() => client.request("event/2026test"), /provider-relative path/);
  assert.throws(() => client.request("//attacker.example/path"), /provider-relative path/);
  assert.throws(() => client.request("https://attacker.example/path"), /provider-relative path/);
  assert.equal(fetchCalled, false);
});

test("binds the default global fetch receiver", async () => {
  const originalFetch = globalThis.fetch;
  let receiver;
  globalThis.fetch = async function (input, init) {
    receiver = this;
    return new Response("{}", { status: 200 });
  };

  try {
    const client = new TBAApiClient({ apiKey: "test-api-key", baseUrl: "https://www.thebluealliance.com/api/v3" });
    const response = await client.request("/events/2026");
    assert.equal(response.status, 200);
    assert.equal(receiver, globalThis);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("returns provider HTTP errors unchanged for the cache adapter to interpret", async () => {
  const response = new Response('{"Error":"rate limited"}', {
    status: 429,
    headers: { "Retry-After": "30", "Content-Type": "application/json" },
  });
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://www.thebluealliance.com/api/v3",
    fetch: async () => response,
  });

  const result = await client.request("/event/2026test");

  assert.equal(result, response);
  assert.equal(result.status, 429);
  assert.equal(result.headers.get("Retry-After"), "30");
  assert.equal(await result.text(), '{"Error":"rate limited"}');
});

test("propagates network failures without converting them into provider responses", async () => {
  const failure = new TypeError("upstream connection failed");
  const client = new TBAApiClient({
    apiKey: "test-api-key",
    baseUrl: "https://www.thebluealliance.com/api/v3",
    fetch: async () => { throw failure; },
  });

  await assert.rejects(client.request("/event/2026test"), (error) => error === failure);
});

test("requires an explicit valid base URL and never calls fetch on configuration failure", () => {
  let called = false;
  const fetch = async () => { called = true; return new Response(); };
  assert.throws(() => new TBAApiClient({ apiKey: "test-api-key", fetch }), /TBA_API_BASE_URL is required/);
  assert.throws(() => new TBAApiClient({ apiKey: "test-api-key", baseUrl: "not a URL", fetch }), /valid absolute URL/);
  assert.throws(() => new TBAApiClient({ apiKey: "test-api-key", baseUrl: "file:///tmp", fetch }), /http or https/);
  assert.equal(called, false);
});
