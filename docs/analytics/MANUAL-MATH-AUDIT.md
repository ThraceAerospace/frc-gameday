# Analytics manual math audit

**Status:** Alpha 4 calculation review  
**Implementation:** packages/analytics  
**Definition catalog:** packages/analytics/src/definitions.ts  
**Independent fixtures:** packages/analytics/test/manual-math-audit.test.mjs and packages/analytics/test/match-flags.test.mjs

This document records the formula inventory, population rules, and independently hand-calculated examples checked during Alpha 4. The fixtures are intentionally small so expected values can be reproduced without relying on the implementation under test. This is not a claim that provider source data or Statbotics' underlying model has been independently validated.

## Population and nullability rules

- A score residual exists only when both the final TBA score and the Statbotics predicted score are finite numbers; negative/unplayed TBA scores are unavailable.
- An EPA total exists only for exactly three distinct alliance team keys with a finite, non-negative pre-match EPA for each team.
- Team EPA contribution samples use the same complete, distinct three-team roster rule and require a strictly positive alliance EPA total.
- A missing input is null/unavailable, not zero. Zero is a valid score, EPA, probability, or penalty value when the source actually supplies it.
- Team match appearances count a team at most once per match, even if malformed source data repeats its key.
- Historical team EPA is the latest non-null post-match EPA, falling back to pre-match EPA, in the supplied match order. This is a sequence-dependent latest value, not an event average.

## Formula inventory

| Calculation | Population and formula | Boundary behavior |
| --- | --- | --- |
| Alliance score residual | One alliance-side observation where actual and predicted scores exist. Actual − predicted. | Positive means above prediction; negative means below. |
| Alliance pre-match EPA total | Exactly three distinct teams with valid non-negative EPA. Sum the three values. | Any missing, non-finite, negative, or duplicate/omitted roster member makes the total unavailable. |
| Team event EPA | Latest post-match EPA, otherwise pre-match EPA, over processed match appearances. | Missing values do not erase the last valid value. Input order determines latest. |
| Team EPA contribution share | For each eligible appearance, 100 × team pre-match EPA / alliance pre-match EPA total; report the mean of that team's eligible shares. | Exclude incomplete, duplicate, negative, non-finite, or zero-total alliances. This is a model share, not robot-attributed scoring. |
| Large score residual review | Collect all available red/blue residuals. Require n ≥ 4. Threshold = max(25 points, 1.5 × population SD). Flag when absolute residual ≥ threshold. | Severity is high at ≥ 2 × threshold; otherwise medium. Sample coverage is low below 6, medium 6–11, high at 12+. |
| Repeated qualification alliance pattern | Qualification only; group by sorted exact set of three distinct team keys. Require at least 2 results and absolute mean residual ≥ 20 points. | Playoff alliances are excluded. High severity requires at least 3 results and absolute mean ≥ 35. |
| Qualification residual anomaly | Require at least 8 qualification alliance residuals. Center = median; spread = 1.4826 × median absolute deviation; margin = max(20, 3 × spread). | The implementation uses the upper-middle sorted element for even-sized medians. Flag if distance from center is strictly greater than margin, or the alliance had ≥ 80% win probability and lost. |
| Qualification prediction calibration | Completed qualification matches with valid probability in [0,1], known winner, and both scores non-negative. Accuracy = correct/n; Brier = mean((p_red − observed_red)²). | Five 20-point probability bins; bin calibration error = observed red win rate − mean predicted red probability. |
| Qualification score prediction | Qualification alliance sides with actual, predicted, and residual values. MAE = mean(abs(residual)); RMSE = sqrt(mean(residual²)); mean residual = mean(residual). | Only available residuals contribute; no sample yields null. |
| Qualification progression | Sort qualification matches by match number, split into early/middle/late thirds using ceiling boundaries, and summarize available residuals in each third. | The number of qualification matches determines the thirds; only scored/predicted alliance sides contribute to error values. |
| Qualification penalty outlier | Completed qualification alliance penalty-point observations. With n ≥ 10, upper fence = Q3 + 1.5 × IQR; if IQR = 0, use the median. | Quartiles use linear interpolation. Flag only values strictly greater than the fence. Missing/negative penalty values exclude that alliance observation. |
| Playoff alliance performance | Scored elimination levels ef/qf/sf/f. Resolve a played three-distinct-team roster against exactly one official TBA alliance roster (including backup replacement); otherwise group by sorted played roster. | Mean residual and sample SD are computed only where predictions exist. Fewer than two residuals gives no sample SD. |
| Team season event comparison | Current event EPA − the team's most recent prior event EPA. Rank descending among eligible teams. | The most recent prior official event is selected before checking data quality. If that event is unusable, exclude the team; do not fall back to an older event. Ties share rank. Component rankings have independent eligible populations. |
| Match prediction label | Red probability ≥ .8 = Strong Red; ≥ .6 = Lean Red; ≤ .2 = Strong Blue; ≤ .4 = Lean Blue; otherwise Toss-up. | All boundaries are inclusive. Exact .5 has no predicted winner. Invalid/non-finite/out-of-range probabilities are unavailable. |
| Match model upset | Completed match with known winner and non-50/50 prediction. Flag if actual winner differs from predicted winner and favorite probability ≥ .6. | TBA winner is preferred; unequal completed scores are the fallback. |
| Phase-specific score anomaly | Same competition phase only. Require at least 8 residuals. Center and MAD use upper-middle values; margin = max(20, 3 × 1.4826 × MAD). | Flag only when absolute distance from phase center is strictly greater than margin. |
| Large score delta | Absolute residuals across event alliance sides. Require n ≥ 20. Threshold is nearest-rank 90th percentile, index ceil(n × .90) − 1. | Flag when absolute residual ≥ threshold. This is not an interpolated percentile. |
| High alliance EPA | Available alliance pre-match EPA totals. Require n ≥ 8. Threshold is nearest-rank 75th percentile, index ceil(n × .75) − 1. | Flag when total ≥ threshold. |
| High alliance penalties | Reuse the qualification penalty outlier result for that match/alliance. | No second threshold is calculated by match flags. |
| Team event investigation | Descriptive team appearance, EPA movement, peer residual, and review evidence. Peer comparisons use same-phase, different-match alliances within max(5 EPA, 20% of the team's alliance EPA total). | Peer interpretation requires at least 3 team matches and 5 peer alliance samples; differences above 10 points are above peers, below −10 are below peers, otherwise similar. It is not causal attribution. |

## Hand-worked fixtures

### Mean and population standard deviation

For [2, 4, 6], mean = 4. Squared deviations are [4, 0, 4], so population variance = 8/3 and population SD = sqrt(8/3). The implementation's population SD is distinct from sample SD.

### Residual and EPA contribution

For actual score 105 and predicted score 95, residual = 10 points. For three pre-match EPAs [10, 20, 30], alliance total = 60. The contribution shares are 16.666…%, 33.333…%, and 50%. With three team EPA values [10,20,30], midpoint-rank percentiles are [0, 0.5, 1]; ties share their midpoint rank.

### Prediction calibration

For red probabilities [0.8, 0.4, 0.6, 0.2] and outcomes [red, blue, blue, red], predicted winners are [red, blue, red, blue]. Two of four are correct, so accuracy = 0.5. Brier squared errors are [0.04, 0.16, 0.36, 0.64], so Brier score = 0.30. The four non-empty bins have calibration errors [0.2, -0.4, -0.6, 0.8] when ordered 80–100%, 40–60%, 60–80%, 20–40%, respectively.

### Upper-median MAD anomaly band

For residuals [0, 0, 0, 0, 10, 10, 10, 100], the upper median is 10. Absolute deviations sort to [0, 0, 0, 10, 10, 10, 10, 90], so upper MAD = 10. Scaled spread = 14.826; margin = max(20, 44.478) = 44.478. Residual 100 is 90 points from center and is outside the band.

### Penalty quartiles and playoff sample SD

For ten alliance penalty observations containing nine zeroes and one 100, Q1 = Q3 = median = 0, IQR = 0, and the zero-IQR rule sets the fence to 0. Only the 100-point observation is flagged. For playoff residuals [3, 7], mean = 5 and sample SD = sqrt(((3−5)² + (7−5)²)/(2−1)) = sqrt(8).

## Corrections made during this audit

- Alliance EPA totals previously accepted any roster length and did not reject negative EPA. They now require exactly three distinct team keys and complete non-negative EPA.
- Team contribution sampling previously accepted duplicate team keys in a three-element roster. It now rejects duplicate rosters.
- Team match appearances previously incremented once for every key occurrence. They now count each team once per match.
- Repeated-qualification and playoff grouping now reject three-element rosters containing duplicate team keys.
- Match flag prediction handling previously allowed NaN/out-of-range numeric values to influence the predicted-winner path even though the label helper rejected non-finite values. It now accepts only finite probabilities in [0,1].

## Remaining limitations

- These checks verify FieldView's arithmetic and population handling against explicit examples. They do not validate the upstream Statbotics model, TBA source correctness, or whether a particular metric is a useful predictor.
- Historical parity fixtures are behavioral comparisons, not independent proof of mathematical correctness.
- Every formula change must update the versioned definition, an independent expected-value fixture, and the audit notes. Do not silently alter thresholds or comparison populations.
