/**
 * Explicit endpoint-specific reconciliation for unchanged TBA resource values.
 * These functions associate/merge records; they do not rename or reinterpret
 * provider fields. Keep provider payloads intact.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasMatchResult(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const alliances = isRecord(value.alliances) ? value.alliances : null;
  const red = alliances && isRecord(alliances.red) ? alliances.red : null;
  const blue = alliances && isRecord(alliances.blue) ? alliances.blue : null;
  const redScore = red?.score;
  const blueScore = blue?.score;
  return value.actual_time != null ||
    value.post_result_time != null ||
    value.score_breakdown != null ||
    (typeof redScore === "number" && redScore >= 0) ||
    (typeof blueScore === "number" && blueScore >= 0);
}

function matchKey(value: unknown): string | null {
  return isRecord(value) && typeof value.key === "string" ? value.key : null;
}

/** Preserve completed match results when the provider regresses a result. A successful TBA matches response is a complete collection, so omitted matches are removed. */
export function reconcilePolledEndpoint(
  endpoint: string,
  latest: unknown,
  fetched: unknown,
): unknown {
  if (!endpoint.endsWith("/matches") || !Array.isArray(latest) || !Array.isArray(fetched)) {
    return fetched;¶»§q«^