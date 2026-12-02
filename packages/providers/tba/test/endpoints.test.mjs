import assert from "node:assert/strict";
import test from "node:test";
import { TBAApiClient } from "../src/client.ts";

test("TBA named operation path identities preserve Alpha 4 endpoint keys", () => {
  assert.equal(TBAApiClient.eventPath("2026test"), "/event/2026test");
  assert.equal(TBAApiClient.eventTeamsPath("2026test"), "/event/2026test/teams");
  assert.equal(TBAApiClient.eventTeamStatusesPath("2026test"), "/event/2026test/teams/statuses");
  assert.equal(TBAApiClient.eventMatchesPath("2026test"), "/event/2026test/matches");
  assert.equal(TBAApiClient.teamPath("frc3461"), "/team/frc3461");
  assert.equal(TBAApiClient.teamEventsPath("frc3461", 2026), "/team/frc3461/events/2026");
  assert.equal(TBAApiClient.teamsByYearPageKeysPath(2026, 0), "/teams/2026/0/keys");
});
