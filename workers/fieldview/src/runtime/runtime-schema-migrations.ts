import type { RuntimeEnvironment } from "./cloudflare.ts";
import { createDiscoveryServiceClient } from "../jobs/discovery-client.ts";
import { dispatchRuntime, type RuntimeKind } from "./runtime-dispatch.ts";

export interface RuntimeSchemaMigrationBatch {
  kind: RuntimeKind;
  next_cursor: string | null;
  scanned: number;
  succeeded: number;
  failed: number;
  results: Array<{
    key: string;
    ok: boolean;
    schema_version?: number;
    error?: string;
  }>;
}

/**
 * Apply the currently deployed SQL schema migrations to one bounded page of
 * registered runtimes. Repeating a page is safe: each DO owns its migration
 * ledger and applies only versions it has not already recorded.
 */
export async function migrateRuntimeSchemaBatch(
  env: RuntimeEnvironment,
  kind: RuntimeKind,
  cursor: string | null,
  requestedLimit = 50,
): Promise<RuntimeSchemaMigrationBatch> {
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    throw new Error("Migration batch limit must be an integer between 1 and 100");
  }
  const prefix = kind === "event" ? "registry/runtime-events/" : "registry/runtime-teams/";
  const registry = createDiscoveryServiceClient(env);
  const page = await registry.list({ prefix, ...(cursor ? { cursor } : {}), limit: requestedLimit });
  const targets = page.keys.flatMap((entry) => {
    if (!entry.startsWith(prefix) || !entry.endsWith(".json")) return [];
    const key = entry.slice(prefix.length, -5);
    const valid = kind === "team" ? /^frc[0-9]+$/.test(key) : /^[0-9]{4}[a-zA-Z0-9_-]+$/.test(key);
    return valid ? [key] : [];
  });
  const results = new Array<RuntimeSchemaMigrationBatch["results"][number]>(targets.length);
  let nextIndex = 0;
  const run = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= targets.length) return;
      const key = targets[index]!;
      try {
        const response = await dispatchRuntime(env, kind, key, "schema-migrate");
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!response.ok || !body || !Number.isSafeInteger(body.schema_version)) {
          results[index] = {
            key,
            ok: false,
            error: typeof body?.error === "string" ? body.error : "Runtime migration failed with HTTP " + response.status,
          };
          continue;
        }
        results[index] = { key, ok: true, schema_version: body.schema_version as number };
      } catch (error) {
        results[index] = { key, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => run()));
  const succeeded = results.filter((item) => item.ok).length;
  return {
    kind,
    next_cursor: page.truncated ? page.cursor ?? null : null,
    scanned: targets.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
