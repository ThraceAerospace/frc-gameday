import test from "node:test";
import assert from "node:assert/strict";
import { mean, standardDeviation, buildAllianceResults, buildTeamRows, buildReviewFindings, buildPlayoffAnalysis } from "../src/calculations.ts";

test("mean and population standard deviation retain existing calculation behavior", () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.equal(standardDeviation([1, 2, 3, 4]), Math.sqrt(1.25));
  assert.equal(mean([]), null);
  assert.equal(standardDeviation([]), null);
});

test("alliance results retain existing score residual and EPA aggregation behavior", () => {
  const records = [{
    match: {
      key: "2026test_qm1", comp_level: "qm", set_number: 1, match_number: 1,
      winning_alliance: "red",
      alliances: {
        red: { team_keys: ["frc1", "frc2", "frc3"], score: 105 },
        blue: { team_keys: ["frc4", "frc5", "frc6"], score: 90 },
      },
    },
    statbotics: {
      pred: { red_score: 100, blue_score: 95 },
      pre_epas: {
        "1": { epa: 10 }, "2": { epa: 20 }, "3": { epa: 30 },
        "4": { epa: 15 }, "5": { epa: 15 }, "6": { epa: 15 },
      },
    },
    statboticsStatus: "ready",
  }];
  const result = buildAllianceResults(records);
  assert.equal(result[0].residual, 5);
  assert.equal(result[0].preEpaTotal, 60);
  assert.equal(result[1].residual, -5);
  assert.equal(result[1].preEpaTotal, 45);
});

function analyticsRecord({ redTeams = ["frc1", "frc2", "frc3"], redEpas = { "1": 10, "2": 20, "3": 30 } } = {}) {
  return {
    match: {
      key: "2026test_qm1",
      comp_level: "qm",
      set_number: 1,
      match_number: 1,
      winning_alliance: "",
      alliances: {
        red: { team_keys: redTeams, score: 100 },
        blue: { team_keys: ["frc4", "frc5", "frc6"], score: 90 },
      },
    },
    statbotics: {
      pred: { red_score: 95, blue_score: 95 },
      pre_epas: Object.fromEntries(
        Object.entries(redEpas).map(([team, epa]) => [team, { epa }]),
      ),
    },
    statboticsStatus: "ready",
  };
}

test("alliance EPA totals require exactly three distinct teams and complete non-negative EPA", () => {
  const incomplete = buildAllianceResults([
    analyticsRecord({ redTeams: ["frc1", "frc2"], redEpas: { "1": 10, "2": 20 } }),
  ])[0];
  const duplicate = buildAllianceResults([
    analyticsRecord({ redTeams: ["frc1", "frc1", "frc2"], redEpas: { "1": 10, "2": 20 } }),
  ])[0];
  const missing = buildAllianceResults([
    analyticsRecord({ redEpas: { "1": 10, "2": 20 } }),
  ])[0];
  const negative = buildAllianceResults([
    analyticsRecord({ redEpas: { "1": -1, "2": 20, "3": 30 } }),
  ])[0];
  const valid = buildAllianceResults([analyticsRecord()])[0];

  assert.equal(incomplete.preEpaTotal, null);
  assert.equal(duplicate.preEpaTotal, null);
  assert.equal(missing.preEpaTotal, null);
  assert.equal(negative.preEpaTotal, null);
  assert.equal(valid.preEpaTotal, 60);
});

test("team EPA contribution sampling excludes duplicate alliance rosters and counts one appearance per match", async () => {
  const { buildTeamRows } = await import("../src/calculations.ts");
  const record = analyticsRecord({
    redTeams: ["frc1", "frc1", "frc2"],
    redEpas: { "1": 10, "2": 20 },
  });
  const rows = buildTeamRows([
    { key: "frc1", team_number: 1 },
    { key: "frc2", team_number: 2 },
  ], null, [record]);

  assert.equal(rows[0].matchesSeen, 1);
  assert.equal(rows[1].matchesSeen, 1);
  assert.equal(rows[0].epaContributionSamples, 0);
  assert.equal(rows[1].epaContributionSamples, 0);
  assert.equal(rows[0].epaContributionPercent, null);
  assert.equal(rows[1].epaContributionPercent, null);
});

test("duplicate alliance rosters cannot create repeated-combination findings or playoff groups", () => {
  const duplicateRoster = ["frc1", "frc1", "frc2"];
  const qualificationResults = ["2026test_qm1", "2026test_qm2"].map((matchKey) => ({
    matchKey,
    matchLabel: matchKey,
    compLevel: "qm",
    color: "red",
    teamKeys: duplicateRoster,
    predicted: 70,
    actual: 100,
    residual: 30,
    preEpaTotal: 60,
    winner: true,
    outcome: "win",
  }));
  assert.deepEqual(buildReviewFindings([], qualificationResults), []);

  const playoff = buildPlayoffAnalysis([{
    ...qualificationResults[0],
    matchKey: "2026test_f1m1",
    compLevel: "f",
  }]);
  assert.equal(playoff.matchCount, 1);
  assert.equal(playoff.allianceCount, 0);
  assert.deepEqual(playoff.alliances, []);
});

test("team rows combine official OPR metrics with latest EPA and average valid contribution samples", () => {
  const first = analyticsRecord({ redEpas: { "1": 10, "2": 20, "3": 30 } });
  const second = analyticsRecord({ redEpas: { "1": 30, "2": 30, "3": 30 } });
  second.match.key = "2026test_qm2";
  second.match.match_number = 2;
  const teams = [
    { key: "frc1", team_number: 1 },
    { key: "frc2", team_number: 2 },
    { key: "frc3", team_number: 3 },
  ];
  const rows = buildTeamRows(teams, {
    oprs: { frc1: 11, frc2: 22, frc3: 33 },
    dprs: { frc1: 1, frc2: 2, frc3: 3 },
    ccwms: { frc1: 10, frc2: 20, frc3: 30 },
  }, [first, second]);

  assert.deepEqual(rows.map((row) => [row.opr, row.dpr, row.ccwm]), [
    [11, 1, 10], [22, 2, 20], [33, 3, 30],
  ]);
  assert.deepEqual(rows.map((row) => row.epa), [30, 30, 30]);
  assert.deepEqual(rows.map((row) => row.matchesSeen), [2, 2, 2]);
  assert.deepEqual(rows.map((row) => row.epaContributionSamples), [2, 2, 2]);
  assert.ok(Math.abs(rows[0].epaContributionPercent - 25) < 1e-12);
  assert.ok(Math.abs(rows[1].epaContributionPercent - (100 / 3)) < 1e-12);
  assert.ok(Math.abs(rows[2].epaContributionPercent - (125 / 3)) < 1e-12);
});

test("team EPA contribution excludes negative, missing, and zero-total alliance estimates", () => {
  const valid = analyticsRecord();
  const negative = analyticsRecord({ redEpas: { "1": -1, "2": 20, "3": 30 } });
  negative.match.key = "2026test_qm2";
  negative.match.match_number = 2;
  const missing = analyticsRecord({ redEpas: { "1": 10, "2": 20 } });
  missing.match.key = "2026test_qm3";
  missing.match.match_number = 3;
  const zeroTotal = analyticsRecord({ redEpas: { "1": 0, "2": 0, "3": 0 } });
  zeroTotal.match.key = "2026test_qm4";
  zeroTotal.match.match_number = 4;
  const rows = buildTeamRows([
    { key: "frc1", team_number: 1 },
    { key: "frc2", team_number: 2 },
    { key: "frc3", team_number: 3 },
  ], null, [valid, negative, missing, zeroTotal]);

  assert.deepEqual(rows.map((row) => row.epaContributionSamples), [1, 1, 1]);
  assert.ok(Math.abs(rows[0].epaContributionPercent - (100 / 6)) < 1e-12);
  assert.ok(Math.abs(rows[1].epaContributionPercent - (100 / 3)) < 1e-12);
  assert.equal(rows[2].epaContributionPercent, 50);
});

test("unposted actual scores and missing predictions remain null rather than becoming zero", () => {
  const record = analyticsRecord();
  record.match.alliances.red.score = -1;
  record.statbotics.pred.red_score = null;
  const result = buildAllianceResults([record]);
  assert.equal(result[0].actual, null);
  assert.equal(result[0].predicted, null);
  assert.equal(result[0].residual, null);
  assert.equal(result[1].actual, 90);
  assert.equal(result[1].predicted, 95);
  assert.equal(result[1].residual, -5);
});

