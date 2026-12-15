import assert from "node:assert/strict";
import test from "node:test";
import { canonicalResourceIdentity } from "../../src/runtime/sqlite-runtime-store.ts";

test("Statbotics collection identity is stable across pagination parameters", () => {
  const firstPage = canonicalResourceIdentity(
    "endpoint:matches?event=2026test&limit=1000&offset=0",
    "provider_resources",
  );
  const secondPage = canonicalResourceIdentity(
    "endpoint:matches?offset=1000&limit=1000&event=2026test",
    "provider_resources",
  );

  assert.equal(firstPage, secondPage);
  assert.equal(firstPage, "statbotics|event|2026test|2026|matches");
});

test("Statbotics event and team collection scopes do not collide", () => {
  const eventCollection = canonicalResourceIdentity(
    "endpoint:team_events?event=2026test&limit=1000&offset=0",
    "provider_resources",
  );
  const teamCollection = canonicalResourceIdentity(
    "endpoint:team_events?team=3461&year=2026&limit=1000&offset=0",
    "provider_resources",
  );

  assert.equal(eventCollection, "statbotics|event|2026test|2026|team_events");
  assert.equal(teamCollection, "statbotics|team|frc3461|2026|team_events");
  assert.notEqual(eventCollection, teamCollection);
});

test("provider source revisions resolve to the same resource identity", () => {
  const endpoint = canonicalResourceIdentity(
    "endpoint:matches?event=2026test&limit=1000&offset=0",
    "provider_resources",
  );
  const representation = canonicalResourceIdentity(
    "source:matches?event=2026test&limit=1000&offset=0:v7",
    "provider_representations",
  );

  assert.equal(representation, endpoint);
});

test("TBA event resources remain distinct from similarly named Statbotics collections", () => {
  const tba = canonicalResourceIdentity(
    "endpoint:event/2026test/matches",
    "provider_resources",
  );
  const statbotics = canonicalResourceIdentity(
    "endpoint:matches?event=2026test",
    "provider_resources",
  );

  assert.equal(tba, "tba|event|2026test|2026|matches");
  assert.equal(statbotics, "statbotics|event|2026test|2026|matches");
  assert.notEqual(tba, statbotics);
});

test("content filters distinguish resources while pagination parameters do not", () => {
  const elimination = canonicalResourceIdentity(
    "endpoint:matches?event=2026test&elim=true&limit=1000&offset=0",
    "provider_resources",
  );
  const qualification = canonicalResourceIdentity(
    "endpoint:matches?offset=1000&limit=500&elim=false&event=2026test",
    "provider_resources",
  );
  const reorderedElimination = canonicalResourceIdentity(
    "endpoint:matches?limit=250&event=2026test&offset=2000&elim=true",
    "provider_resources",
  );

  assert.notEqual(elimination, qualification);
  assert.equal(elimination, reorderedElimination);
  assert.equal(
    elimination,
    "statbotics|event|2026test|2026|matches|filters=elim=true",
  );
  assert.equal(
    qualification,
    "statbotics|event|2026test|2026|matches|filters=elim=false",
  );
});
