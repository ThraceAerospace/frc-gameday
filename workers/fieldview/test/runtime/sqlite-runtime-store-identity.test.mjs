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

test("TBA team-season collections preserve team and season identity", () => {
  const events2026 = canonicalResourceIdentity(
    "endpoint:/team/frc3461/events/2026",
    "provider_resources",
  );
  const events2027 = canonicalResourceIdentity(
    "endpoint:/team/frc3461/events/2027",
    "provider_resources",
  );
  const media2026 = canonicalResourceIdentity(
    "endpoint:/team/frc3461/media/2026",
    "provider_resources",
  );

  assert.equal(events2026, "tba|team|frc3461|2026|events");
  assert.equal(events2027, "tba|team|frc3461|2027|events");
  assert.equal(media2026, "tba|team|frc3461|2026|media");
  assert.notEqual(events2026, events2027);
  assert.notEqual(events2026, media2026);
});

test("numeric FRC Colors team routes cannot collide with TBA team-key routes", () => {
  const colors = canonicalResourceIdentity(
    "endpoint:/team/3461",
    "provider_resources",
  );
  const tba = canonicalResourceIdentity(
    "endpoint:/team/frc3461",
    "provider_resources",
  );

  assert.equal(colors, "frc-colors|team|3461|none|team-resource");
  assert.equal(tba, "tba|team|frc3461|none|team-resource");
  assert.notEqual(colors, tba);
});

test("Statbotics singular team-event identity is distinct from team-season collections", () => {
  const singular = canonicalResourceIdentity(
    "endpoint:team_event/3461/2026rikin",
    "provider_resources",
  );
  const season = canonicalResourceIdentity(
    "endpoint:team_events?team=3461&year=2026&limit=1000&offset=0",
    "provider_resources",
  );

  assert.equal(singular, "statbotics|team|frc3461|2026|team-event");
  assert.equal(season, "statbotics|team|frc3461|2026|team_events");
  assert.notEqual(singular, season);
});

test("standalone Statbotics year filters remain part of resource identity", () => {
  const year2026 = canonicalResourceIdentity(
    "endpoint:matches?year=2026",
    "provider_resources",
  );
  const year2027 = canonicalResourceIdentity(
    "endpoint:matches?year=2027",
    "provider_resources",
  );
  const unfiltered = canonicalResourceIdentity(
    "endpoint:matches",
    "provider_resources",
  );
  const district = canonicalResourceIdentity(
    "endpoint:matches?year=2026&district=ne",
    "provider_resources",
  );

  assert.equal(year2026, "statbotics|runtime|global|none|matches|filters=year=2026");
  assert.equal(year2027, "statbotics|runtime|global|none|matches|filters=year=2027");
  assert.notEqual(year2026, year2027);
  assert.notEqual(year2026, unfiltered);
  assert.equal(
    district,
    "statbotics|runtime|global|none|matches|filters=district=ne&year=2026",
  );
});

test("Statbotics year is omitted from filters only when encoded in event or team scope", () => {
  const eventWithYear = canonicalResourceIdentity(
    "endpoint:matches?event=2026test&year=2026",
    "provider_resources",
  );
  const eventWithoutYear = canonicalResourceIdentity(
    "endpoint:matches?event=2026test",
    "provider_resources",
  );
  const eventDifferentYear = canonicalResourceIdentity(
    "endpoint:matches?event=2026test&year=2025",
    "provider_resources",
  );

  assert.equal(eventWithYear, eventWithoutYear);
  assert.notEqual(eventWithYear, eventDifferentYear);
});

test("Statbotics team-year path does not mistake the team number for the season", () => {
  const teamYear = canonicalResourceIdentity(
    "endpoint:team_year/3461/2026",
    "provider_resources",
  );
  assert.equal(teamYear, "statbotics|team|frc3461|2026|team-year");
});

test("numeric FRC Colors team subresources use only trailing year segments", () => {
  const profile = canonicalResourceIdentity(
    "endpoint:/team/3461",
    "provider_resources",
  );
  const events = canonicalResourceIdentity(
    "endpoint:/team/3461/events/2026",
    "provider_resources",
  );

  assert.equal(profile, "frc-colors|team|3461|none|team-resource");
  assert.equal(events, "frc-colors|team|3461|2026|events");
});
