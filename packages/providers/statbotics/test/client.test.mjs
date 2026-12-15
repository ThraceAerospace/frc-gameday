import assert from "node:assert/strict";
import test from "node:test";
import { StatboticsApiClient } from "../src/client.ts";

test("named Statbotics collection operation builds filters and conditional request", async () => {
  let captured;
  const logs = [];
  const response = new Response(null, { status: 304 });
  const client = new StatboticsApiClient({
    baseUrl: "https://statbotics.example.test/",
    fetch: async (url, init) => { captured = { url, init }; return response; },
    logger: (entry) => logs.push(entry),
  });
  const result = await client.getMatches({ event: "2026test" }, 1000, 0, '"v0"');
  assert.equal(result, response);
  assert.equal(captured.url, "https://statbotics.example.test/v3/matches?event=2026test&limit=1000&offset=0");
  assert.equal(new Headers(captured.init.headers).get("If-None-Match"), '"v0"');
  assert.equal(new Headers(captured.init.headers).get("User-Agent"), "FieldView/Alpha4 (+https://github.com/ThraceAerospace/frc-gameday)");
  assert.equal(captured.init.cache, "no-store");
  assert.equal(logs[0].operation, "getMatches");
  assert.equal(logs[0].result, "not-modified");
});

test("named Statbotics resource operations encode path parameters", async () => {
  const urls = [];
  const client = new StatboticsApiClient({ baseUrl: "https://statbotics.example.test", fetch: async (url) => { urls.push(url); return new Response("{}"); } });
  await client.getMatch("2026test_qm1/unsafe");
  await client.getTeamYear(3461, 2026);
  await client.getTeamEvents({ team: 3461, year: 2026 });
  assert.equal(urls[0], "https://statbotics.example.test/v3/match/2026test_qm1%2Funsafe");
  assert.equal(urls[1], "https://statbotics.example.test/v3/team_year/3461/2026");
  assert.equal(urls[2], "https://statbotics.example.test/v3/team_events?team=3461&year=2026&limit=1000&offset=0");
});

test("Statbotics logs and rethrows network errors", async () => {
  const failure = new TypeError("connection reset"), logs = [];
  const client = new StatboticsApiClient({ baseUrl: "https://statbotics.example.test", fetch: async () => { throw failure; }, logger: (entry) => logs.push(entry) });
  await assert.rejects(client.getMatch("2026test_qm1"), (error) => error === failure);
  assert.equal(logs[0].result, "network-error");
});

test("requires an explicit valid Statbotics base URL before any fetch", () => {
  let called = false;
  const fetch = async () => { called = true; return new Response(); };
  assert.throws(() => new StatboticsApiClient({ fetch }), /STATBOTICS_API_BASE_URL is required/);
  assert.throws(() => new StatboticsApiClient({ baseUrl: "not a URL", fetch }), /valid absolute URL/);
  assert.throws(() => new StatboticsApiClient({ baseUrl: "file:///tmp", fetch }), /http or https/);
  assert.equal(called, false);
});

test("collection filter types follow the generated OpenAPI query contracts", async () => {
  const urls = [];
  const client = new StatboticsApiClient({
    baseUrl: "https://statbotics.example.test",
    fetch: async (url) => { urls.push(url); return Response.json([]); },
  });

  await client.getMatches({
    year: 2026,
    district: "ne",
    week: 1,
    metric: "epa",
    ascending: false,
    elim: true,
  });
  await client.getTeamEvents({
    year: 2026,
    country: "USA",
    state: "CT",
    district: "ne",
    type: "regional",
    week: 1,
    metric: "epa",
    ascending: false,
  });

  assert.equal(
    urls[0],
    "https://statbotics.example.test/v3/matches?year=2026&district=ne&week=1&metric=epa&ascending=false&elim=true&limit=1000&offset=0",
  );
  assert.equal(
    urls[1],
    "https://statbotics.example.test/v3/team_events?year=2026&country=USA&state=CT&district=ne&type=regional&week=1&metric=epa&ascending=false&limit=1000&offset=0",
  );
});
