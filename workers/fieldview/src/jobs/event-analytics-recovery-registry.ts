import type { DiscoveryServiceClient } from "./discovery-client.ts";

const DEFAULT_PAGE_SIZE = 1000;

interface RecoveryCursorRecord {
  year: number;
  cursor: string | null;
  updated_at: number;
}

/**
 * Read one rotating page of the current-season EventRuntime registry.
 *
 * The durable keyset cursor avoids re-reading the entire season registry on
 * every coordinator invocation. Reaching the end wraps the next invocation
 * back to the beginning, so newly registered and older events remain covered.
 */
export async function loadEventAnalyticsRecoveryRegistry(
  store: DiscoveryServiceClient,
  year: number,
  now: number,
  pageSize = DEFAULT_PAGE_SIZE,
): Promise<string[]> {
  const prefix = "registry/runtime-events/" + year;
  const cursorKey = "system/event-analytics-recovery-cursors/" + year + ".json";
  const stored = await store.get<RecoveryCursorRecord>(cursorKey);
  const storedCursor = stored && stored.year === year &&
    typeof stored.cursor === "string" && stored.cursor.startsWith(prefix)
    ? stored.cursor
    : undefined;
  let cursor = storedCursor;

  let result = await store.list({
    prefix,
    limit: pageSize,
    ...(cursor ? { cursor } : {}),
  });

  // A stale cursor can point beyond the final key after records are removed.
  // Wrap immediately rather than returning an empty page and delaying recovery.
  if (result.keys.length === 0 && cursor) {
    cursor = undefined;
    result = await store.list({ prefix, limit: pageSize });
  }

  if (result.truncated && !result.cursor) {
    throw new Error("Event analytics recovery registry pagination lost its cursor");
  }

  const nextCursor = result.truncated ? result.cursor! : null;
  if (result.keys.length > 0 || storedCursor !== (nextCursor ?? undefined)) {
    await store.put(cursorKey, JSON.stringify({
      year,
      cursor: nextCursor,
      updated_at: now,
    } satisfies RecoveryCursorRecord));
  }

  return result.keys;
}
