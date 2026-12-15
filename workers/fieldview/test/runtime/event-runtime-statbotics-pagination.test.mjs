import assert from "node:assert/strict";
import test from "node:test";
import { EventRuntime } from "../../src/runtime/event-runtime.ts";
import { StatboticsApiClient } from "../../../../packages/providers/statbotics/src/client.ts";

class MemoryStorage {
  values = new Map();

  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, value); }
  async delete(key) { return this.values.delete(key); }
  async list(options = {}) {
    const entries = [...this.values.entries()]
      .filter(([key]) => !options.prefix || key.startsWith(options.prefix))
      .filter(([key]) => !options.startAfter || key > options.startAfter)
      .filter(([key]) => !options.endBefore || key < options.endBefore)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, options.limit ?? 1000);
    return new Map(entries);
  }
  async transaction(callback) { return callback(this); }
}

const eventKey = "2026test";
const endpoint = StatboticsApiClient.matchesPath({ event: eventKey }, 1000, 0);

function createRuntime(storage, fetcher) {
  return new EventRuntime({ storage }, {
    TBA_API_KEY: "test-api-key",
    TBA_API_BASE_URL: "https://www.thebluealliance.com/api/v3",
    STATBOTICS_API_BASE_URL: "https://api-statbotics.popcornpenguins.com",
    FRC_COLORS_API_BASE_URL: "https://api.frc-colors.com/v1",
    RUNTIME_ADMIN_TOKEN: "runtime-token",
    fetcher,
  }, eventKey);
}

async function refresh(runtime) {
  return runtime.fetch(new Request("https://event-runtime/refresh", {
    method: "POST",
    headers: {
      Authorization: "Bearer runtime-token",
      "X-FieldView-Event-Key": eventKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ endpoints: [endpoint] }),
  }));
}

test("EventRuntime aggregates sequential Statbotics pages before publishing one collection", async () => {
  const storage = new MemoryStorage();
  const requests = [];
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    key: `${eventKey}_qm${index + 1}`,
    pred: { red_score: index, blue_score: 0 },
  }));
  const fetcher = async (input) => {
    const url = new URL(String(input));
    requests.push(Number(url.searchParams.get("offset")));
    if (url.searchParams.get("offset") === "0") {
      return Response.json(firstPage, {
        headers: { "ETag": '"page-one"', "Cache-Control": "max-age=120" },
      });
    }
    return Response.json([firstPage[0], {
      key: `${eventKey}_qm1001`,
      pred: { red_score: 1001, blue_score: 0 },
    }], {
      headers: { "ETag": '"page-two"', "Cache-Control": "max-age=60" },
    });
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 200);
  assert.deepEqual(requests, [0, 1000], "pages are fetched sequentially");
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "available");
  assert.equal(state.providerData.length, 1001, "identical duplicate keys are deduplicated");
  assert.equal(state.providerData.at(-1).key, `${eventKey}_qm1001`);
  assert.equal(state.etag, null, "a page ETag must not be stored as the aggregate validator");
  assert.ok(state.expiresAt <= Date.now() + 60_000);
});

test("a failed later Statbotics page retains the last-good aggregate", async () => {
  const storage = new MemoryStorage();
  const previous = [{
    key: `${eventKey}_qm1`,
    pred: { red_score: 99, blue_score: 90 },
  }];
  storage.values.set("endpoint:" + endpoint, {
    endpoint,
    status: "available",
    data: previous,
    providerData: previous,
    etag: '"previous-aggregate"',
    lastFetchedAt: Date.now() - 5_000,
    expiresAt: Date.now() + 60_000,
    revision: 4,
    validatorRevision: 2,
    lastAttemptAt: null,
    lastWebhookAt: null,
  });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    if (calls === 1) {
      return Response.json(Array.from({ length: 1000 }, (_, index) => ({
        key: `${eventKey}_new${index}`,
      })));
    }
    return new Response("upstream unavailable", { status: 503 });
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 503);
  assert.equal(calls, 2);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "stale");
  assert.deepEqual(state.providerData, previous);
  assert.deepEqual(state.data, previous);
  assert.equal(state.revision, 4);
});

test("conflicting duplicate Statbotics match keys reject the aggregate", async () => {
  const storage = new MemoryStorage();
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    key: `${eventKey}_qm${index + 1}`,
    pred: { red_score: index },
  }));
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return calls === 1
      ? Response.json(firstPage)
      : Response.json([{ key: firstPage[0].key, pred: { red_score: -1 } }]);
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 503);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "failed");
  assert.equal(state.providerData, null);
});

test("an exactly full Statbotics page requires an empty terminal page", async () => {
  const storage = new MemoryStorage();
  const offsets = [];
  const fullPage = Array.from({ length: 1000 }, (_, index) => ({
    key: `${eventKey}_full${index}`,
  }));
  const fetcher = async (input) => {
    const url = new URL(String(input));
    const offset = Number(url.searchParams.get("offset"));
    offsets.push(offset);
    return Response.json(offset === 0 ? fullPage : []);
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 200);
  assert.deepEqual(offsets, [0, 1000]);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.providerData.length, 1000);
});

test("an unchanged complete Statbotics aggregate does not advance its content revision", async () => {
  const storage = new MemoryStorage();
  const records = [
    { key: `${eventKey}_qm1`, pred: { red_score: 100 } },
    { key: `${eventKey}_qm2`, pred: { red_score: 101 } },
  ];
  const fetcher = async () => Response.json(records);
  const runtime = createRuntime(storage, fetcher);

  assert.equal((await refresh(runtime)).status, 200);
  const first = await storage.get("endpoint:" + endpoint);
  assert.equal((await refresh(runtime)).status, 200);
  const second = await storage.get("endpoint:" + endpoint);

  assert.deepEqual(second.providerData, records);
  assert.equal(second.revision, first.revision);
  assert.equal(second.validatorRevision, first.validatorRevision + 1);
});

test("Statbotics pagination continues beyond 100 pages until a short terminal page", async () => {
  const storage = new MemoryStorage();
  const offsets = [];
  const fetcher = async (input) => {
    const url = new URL(String(input));
    const offset = Number(url.searchParams.get("offset"));
    offsets.push(offset);
    if (offset < 100_000) {
      return Response.json(Array.from({ length: 1000 }, (_, index) => ({
        key: `${eventKey}_large${offset + index}`,
      })));
    }
    return Response.json([{ key: `${eventKey}_large${offset}` }]);
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 200);
  assert.equal(offsets.length, 101);
  assert.equal(offsets[0], 0);
  assert.equal(offsets.at(-1), 100_000);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "available");
  assert.equal(state.providerData.length, 100_001);
});

test("a repeated full Statbotics page fails safely instead of looping forever", async () => {
  const storage = new MemoryStorage();
  const fullPage = Array.from({ length: 1000 }, (_, index) => ({
    key: `${eventKey}_repeat${index}`,
  }));
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return Response.json(fullPage);
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 503);
  assert.equal(calls, 2);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "failed");
  assert.equal(state.providerData, null);
});

test("a later-page Statbotics 404 is treated as an incomplete collection, not unavailable", async () => {
  const storage = new MemoryStorage();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return calls === 1
      ? Response.json(Array.from({ length: 1000 }, (_, index) => ({ key: `${eventKey}_page${index}` })))
      : new Response(null, { status: 404 });
  };

  const response = await refresh(createRuntime(storage, fetcher));
  assert.equal(response.status, 503);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "failed");
  assert.equal(state.providerData, null);
});

test("a first-page Statbotics 404 marks the collection unavailable", async () => {
  const storage = new MemoryStorage();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return new Response(null, { status: 404 });
  };

  await refresh(createRuntime(storage, fetcher));
  assert.equal(calls, 1);
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "unavailable");
  assert.equal(state.lastHttpStatus, 404);
});

test("malformed Statbotics pages cannot be published", async () => {
  for (const malformed of [
    { key: `${eventKey}_not-an-array` },
    [{ pred: { red_score: 1 } }],
  ]) {
    const storage = new MemoryStorage();
    const response = await refresh(createRuntime(storage, async () => Response.json(malformed)));
    assert.equal(response.status, 503);
    const state = await storage.get("endpoint:" + endpoint);
    assert.equal(state.status, "failed");
    assert.equal(state.providerData, null);
  }
});

test("aggregate cache freshness is omitted unless every page supplies max-age", async () => {
  const storage = new MemoryStorage();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    if (calls === 1) {
      return Response.json(Array.from({ length: 1000 }, (_, index) => ({
        key: `${eventKey}_cache${index}`,
      })), { headers: { "Cache-Control": "max-age=120" } });
    }
    return Response.json([{ key: `${eventKey}_cache-terminal` }]);
  };

  await refresh(createRuntime(storage, fetcher));
  const state = await storage.get("endpoint:" + endpoint);
  assert.equal(state.status, "available");
  assert.equal(state.expiresAt, null);
});
