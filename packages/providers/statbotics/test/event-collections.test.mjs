import assert from "node:assert/strict";
import test from "node:test";
import { StatboticsApiClient } from "../src/client.ts";

test("event-wide matches collection supports sequential page offsets", async () => {
  const requests = [];
  const client = new StatboticsApiClient({
    baseUrl: "https://statbotics.example.test",
    fetch: async (url, init) => {
      requests.push({ url, init });
      return new Response("[]");
    },
  });

  await client.getMatches({ event: "2026test" }, 1000, 0);
  await client.getMatches({ event: "2026test" }, 1000, 1000);

  assert.deepEqual(requests.map(({ url }) => url), [
    "https://statbotics.example.test/v3/matches?event=2026test&limit=1000&offset=0",
    "https://statbotics.example.test/v3/matches?event=2026test&limit=1000&offset=1000",
  ]);
});

test("event-wide team-event collection is distinct from team-scoped lookup", async () => {
  const urls = [];
  const client = new StatboticsApiClient({
    baseUrl: "https://statbotics.example.test",
    fetch: async (url) => { urls.push(url); return new Response("[]"); },
  });

  await client.getTeamEvents({ event: "2026test" }, 1000, 0);
  await client.getTeamEvents({ team: 3461, year: 2026 }, 1000, 0);

  assert.equal(
    urls[0],
    "https://statbotics.example.test/v3/team_events?event=2026test&limit=1000&offset=0",
  );
  assert.equal(
    urls[1],
    "https://statbotics.example.test/v3/team_events?team=3461&year=2026&limit=1000&offset=0",
  );
});
