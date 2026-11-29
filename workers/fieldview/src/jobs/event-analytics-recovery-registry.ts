import type { DiscoveryServiceClient } from "./discovery-client.ts";

const DEFAULT_PAGE_SIZE = 20;

interface RecoveryCursorRecord {
  year: number;
  cursor: string | null;
}

export interface EventAnalyticsRecoveryRegistryPage {
  keys: string[];
  hasMore: boolean;
  previousCursor: string | null;
  nextCursor: string | null;
}

/**
 * Read one rotating page of the current-season EventRuntime registry.
 *
 * Cursor advancement is deliberately separate: the coordinator commits the
 * next cursor only after every analytics-state check in this page succeeds.
 */
export async function loadEventAnalyticsRecoveryRegistry(
  store: DiscoveryServiceClient,
  year: number,
  pageSize = DEFAULT_PAGE_SIZE,
): Promise<EventAnalyticsRecoveryRegistryPage> {
  const prefix = "registry/runtime-events/" + year;
  const cursorKey = "system/event-analytics-recovery-cursors/" + year + ".json";
  const stored = await store.get<RecoveryCursorRecord>(cursorKey);
  const storedCursor = stored && stored.year === year &&
    typeof stored.cursor === "string" && stored.cursor.startsWith(prefix)
    ? stored.cursor
    : null;
  let cursor = storedCursor ?? undefined;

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

  return {
    keys: result.keys,
    hasMore: result.truncated,
    previousCursor: storedCursor,
    nextCursor: result.truncated ? result.cursor! : null,
  };
}

/** Commit a page cursor only if no other coordinator invocation has advanced it. */
export async function commitEventAnalyticsRecoveryRegistryCursor(
  store: DiscoveryServiceClient,
  year: number,
  previousCursor: string | null,
  nextCursor: string | null,
): Promise<void> {
  if (previousCursor === nextCursor) return;

  const prefix = "registry/runtime-events/" + year;
  const cursorKey = "system/event-analytics-recovery-cursors/" + year + ".json";
  const current = await store.get<RecoveryCursorRecord>(cursorKey);
  const currentCursor = current && current.year === year &&
    (current.cursor === null ||
      (typeof current.cursor === "string" && current.cursor.startsWith(prefix)))
    ? current.cursor
    : null;

  // Another invocation already moved the cursor. Never overwrite its progress.
  if (currentCursor !== previousCursor || currentCursor === nextCursor) return;

  await store.put(cursorKey, JSON.stringify({
    year,
    cursor: nextCursor,
  } satisfies RecoveryCursorRecord));
}
