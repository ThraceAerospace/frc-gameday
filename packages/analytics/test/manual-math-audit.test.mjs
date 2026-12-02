import test from "node:test";
import assert from "node:assert/strict";
import {
  mean,
  standardDeviation,
  buildAllianceResults,
  buildTeamRows,
  buildQualificationAnalysis,
  buildQualificationAnomalies,
  buildPlayoffAnalysis,
} from "../src/calculations.ts";

function makeRecord({
  number,
  probability = 0.5,
  winner = "",
  redScore = 100,
  blueScore = 90,
  redPrediction = 95,
  bluePrediction = 95,
  redEpas = { "1": 10, "2": 20, "3": 30 },
  blueEpas = { "4": 15, "5": 15, "6": 15 },
  redFouls = 0,
  blueFouls = 0,
}) {
  const key = "2026audit_qm" + number;
  return {
    match: {
      key,
      comp_level: "qm",
      set_number: 1,
      match_number: number,
      winning_alliance: winner,
      alliances: {
        red: { team_keys: ["frc1", "frc2", "frc3"], score: redScore },
        blue: { team_keys: ["frc4", "frc5", "frc6"], score: blueScore },
      },
      score_breakdown: {
        red: { foulPoints: redFouls },
        blue: { foulPoints: blueFouls },
      },
    },
    statbotics: {
      pred: { red_score: redPrediction, blue_score: bluePrediction, red_win_prob: probability },
      pre_epas: {
        ...Object.fromEntries(Object.entries(redEpas).map(([team, epa]) => [team, { epa }])),
        ...Object.fromEntries(Object.entries(blueEpas).map(([team, epa]) => [team, { epa }])),
      },
    },
    statboticsStatus: "ready",
  };
}

test("hand calculation: mean and population standard deviation", () => {
  // Mean([2, 4, 6]) = 4; population variance = (4 + 0 + 4) / 3.
  assert.equal(mean([2, 4, 6]), 4);
  assert.ok(Math.abs(standardDeviation([2, 4, 6]) - Math.sqrt(8 / 3)) < 1e-12);
  assert.equal(mean([]), null);
  assert.equal(standardDeviation([]), null);
});

test("hand calculation: alliance residual, complete EPA total, percentile, and contribution share", () => {
  const record = makeRecord({
    number: 1,
    redScore: 105,
    redPrediction: 95,
    redEpas: { "1": 10, "2": 20, "3": 30 },
  });
  const alliances = buildAllianceResults([record]);
  assert.equal(alliances[0].residual, 10);
  assert.equal(alliances[0].preEpaTotal, 60);

  const rows = buildTeamRows([
    { key: "frc1", team_number: 1 },
    { key: "frc2", team_number: 2 },
    { key: "frc3", team_number: 3 },
  ], null, [record]);
  assert.deepEqual(rows.map((row) => row.epaPercentile), [0, 0.5, 1]);
  assert.ok(Math.abs(rows[0].epaContributionPercent - (10 / 60 * 100)) < 1e-12);
  assert.ok(Math.abs(rows[1].epaContributionPercent - (20 / 60 * 100)) < 1e-12);
  assert.ok(Math.abs(rows[2].epaContributionPercent - 50) < 1e-12);
  assert.deepEqual(rows.map((row) => row.epaContributionSamples), [1, 1, 1]);
});

test("hand calculation: qualification calibration and Brier score", () => {
  const records = [
    makeRecord({ number: 1, probability: 0.8, winner: "red" }),
    makeRecord({ number: 2, probability: 0.4, winner: "blue" }),
    makeRecord({ number: 3, probability: 0.6, winner: "blue" }),
    makeRecord({ number: 4, probability: 0.2, winner: "red" }),
  ];
  const analysis = buildQualificationAnalysis(records, records.map((record) => record.match), buildAllianceResults(records));
  assert.equal(analysis.predictionCalibration.matchCount, 4);
  assert.equal(analysis.predictionCalibration.correctCount, 2);
  assert.equal(analysis.predictionCalibration.accuracy, 0.5);
  // Squared errors: .04, .16, .36, .64; mean = .30.
  assert.ok(Math.abs(analysis.predictionCalibration.brierScore - 0.3) < 1e-12);
  const bins = analysis.predictionCalibration.bins;
  assert.deepEqual(bins.map((bin) => [bin.label, bin.count]), [
    ["20–40%", 1],
    ["40–60%", 1],
    ["60–80%", 1],
    ["80–100%", 1],
  ]);
  assert.deepEqual(bins.map((bin) => bin.calibrationError).slice(0, 3), [0.8, -0.4, -0.6]);
  assert.ok(Math.abs(bins[3].calibrationError - 0.2) < 1e-12);
});

test("hand calculation: upper-median MAD qualification anomaly band", () => {
  const residuals = [0, 0, 0, 0, 10, 10, 10, 100];
  const records = residuals.map((_, index) => ({
    match: {
      key: "2026audit_qm" + (index + 1),
      comp_level: "qm",
      match_number: index + 1,
    },
    statbotics: { pred: { red_win_prob: 0.5 } },
  }));
  const allianceResults = residuals.map((residual, index) => ({
    matchKey: records[index].match.key,
    compLevel: "qm",
    color: "red",
    teamKeys: ["frc1", "frc2", "frc3"],
    predicted: 100 - residual,
    actual: 100,
    residual,
  }));
  const anomalies = buildQualificationAnomalies(records, allianceResults);
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].matchKey, "2026audit_qm8");
  // Upper median is 10; upper median absolute deviation is 10.
  assert.ok(Math.abs(anomalies[0].marginOfError - (3 * 1.4826 * 10)) < 1e-10);
  assert.ok(Math.abs(anomalies[0].standardizedResidual - (90 / (1.4826 * 10))) < 1e-10);
});

test("hand calculation: penalty quartiles and playoff sample standard deviation", () => {
  const records = Array.from({ length: 5 }, (_, index) => makeRecord({
    number: index + 1,
    redFouls: 0,
    blueFouls: index === 4 ? 100 : 0,
  }));
  const qualification = buildQualificationAnalysis(records, records.map((record) => record.match), buildAllianceResults(records));
  // Ten alliance observations: nine zeroes and one 100. Q1=Q3=median=0,
  // so the zero-IQR rule uses threshold 0 and flags only the 100-point side.
  assert.equal(qualification.penalties.sampleSize, 5);
  assert.equal(qualification.penalties.totalPenaltyPoints, 100);
  assert.equal(qualification.penalties.outlierThreshold, 0);
  assert.equal(qualification.penalties.flaggedMatches.length, 1);
  assert.equal(qualification.penalties.flaggedMatches[0].blueFlagged, true);

  const playoff = buildPlayoffAnalysis([
    { matchKey: "2026audit_f1m1", compLevel: "f", teamKeys: ["frc1", "frc2", "frc3"], actual: 100, predicted: 97, residual: 3, outcome: "win" },
    { matchKey: "2026audit_f1m2", compLevel: "f", teamKeys: ["frc1", "frc2", "frc3"], actual: 90, predicted: 83, residual: 7, outcome: "loss" },
  ]);
  assert.equal(playoff.allianceCount, 1);
  assert.equal(playoff.alliances[0].meanResidual, 5);
  // Sample SD of [3, 7] is sqrt(((3-5)^2 + (7-5)^2) / (2-1)).
  assert.ok(Math.abs(playoff.alliances[0].residualStandardDeviation - Math.sqrt(8)) < 1e-12);
});
