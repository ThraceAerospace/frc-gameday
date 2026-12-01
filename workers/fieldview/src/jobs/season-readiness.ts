import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { dispatchRuntime } from "../runtime/runtime-dispatch.ts";
import { createDiscoveryServiceClient } from "./discovery-client.ts";
import { acquireRuntimeBootstrap } from "./runtime-bootstrap-acquisition.ts";

type RefreshKind = "event" | "team";

type SeasonWorkflowInput = { year: number; requestedAt?: number; eventKeys?: string[]; teamKeys?: string[] };
type ResolverInput = { requestedAt?: number };

export interface SeasonEnvironment extends RuntimeEnvironment {
  SEASON_DISCOVERY: Workflow;
  EVENT_SEASON_READINESS: Workflow;
  TEAM_SEASON_READINESS: Workflow;
  SEASON_STATUS_RESOLVER: Workflow;
}

const validYear = (year: unknown): year is number =>
  Number.isInteger(year) && Number(year) >= 1992 && Number(year) <= 2200;
const validTeam = (key: unknown): key is string => typeof key === "string" && /^frc[0-9]+$/.test(key);
const validEvent = (key: unknown): key is string => typeof key === "string" && /^[a-zA-Z0-9_-]+$/.test(key);


async function readJson<T>(env: SeasonEnvironment, key: string): Promise<T | null> {
  const object = await createDiscoveryServiceClient(env).get<T>(key);
  return object;
}

async function ensureRegistered(
  env: SeasonEnvironment,
  kind: RefreshKind,
  keys: string[],
  year: number,
  step: WorkflowStep,
): Promise<string[]> {
  const namespace = kind === "event" ? env.EVENT_RUNTIME : env.TEAM_RUNTIME;
  if (!namespace) throw new Error(kind + " runtime namespace is unavailable");
  const prefix = kind === "event" ? "registry/runtime-events/" : "registry/runtime-teams/";
  const store = createDiscoveryServiceClient(env);
  const registered = new Set(await step.do(kind + "-read-runtime-registration-markers-exact", async () => {
    const results = await Promise.all(keys.map(async (key) => {
      try {
        return await store.get(prefix + key + ".json") !== null ? key : null;
      } catch {
        return null;
      }
    }));
    return results.filter((key): key is string => key !== null);
  }));
  const missing = [...new Set(keys)].filter((key) => !registered.has(key));
  for (let offset = 0; offset < missing.length; offset += 10) {
    const chunk = missing.slice(offset, offset + 10);
    await step.do(kind + "-register-runtime-chunk-" + offset, async () => {
      for (const key of chunk) {
        const stub = namespace.get(namespace.idFromName(key));
        const identityHeader = kind === "event" ? "X-FieldView-Event-Key" : "X-FieldView-Team-Key";
        const response = await stub.fetch(new Request("https://" + kind + "-runtime/register", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + env.RUNTIME_ADMIN_TOKEN,
            [identityHeader]: key,
          },
        }));
        if (!response.ok) throw new Error(kind + " runtime registration failed for " + key + " (HTTP " + response.status + ")");
        await store.put(prefix + key + ".json", JSON.stringify({ year, registered_at: Date.now() }));
      }
      return { registered: chunk.length };
    });
    for (const key of chunk) registered.add(key);
  }
  return [...registered];
}

async function runSeasonReadiness(
  env: SeasonEnvironment,
  event: WorkflowEvent<SeasonWorkflowInput>,
  step: WorkflowStep,
  kind: RefreshKind,
): Promise<Record<string, unknown>> {
  const year = event.payload?.year;
  if (!validYear(year)) throw new Error("Season readiness requires a four-digit year between 1992 and 2200");
  const store = createDiscoveryServiceClient(env);
  const workflowId = event.instanceId;
  const type = kind + "-readiness";
  const prefix = "admin/workflow-runs/" + type + "/" + workflowId;
  const startedAt = event.payload?.requestedAt ?? Date.now();
  const initial = {
    workflow_id: workflowId, workflow_type: type, status: "running", year,
    started_at: startedAt, updated_at: Date.now(), completed_at: null,
    total: 0, result_chunks: 0, summary: null, error: null,
  };
  await step.do("persist-season-readiness-start", async () => {
    await store.put(prefix + "/record.json", JSON.stringify(initial));
    await store.put("admin/workflow-runs/index/" + type + "/" + String(startedAt).padStart(16, "0") + "-" + workflowId + ".json",
      JSON.stringify({ workflow_id: workflowId, workflow_type: type, year, started_at: startedAt, status: "running" }));
    return { workflow_id: workflowId, year };
  });

  let keys: string[];
  if (kind === "event") {
    const directory = await readJson<{ year: number; events: Array<{ key: string }> }>(env, "discovery/events/" + year + ".json");
    if (!directory || directory.year !== year || !Array.isArray(directory.events)) {
      throw new Error("Event discovery for " + year + " is missing; run season discovery first");
    }
    const discoveredKeys = [...new Set(directory.events.map((item) => item?.key).filter(validEvent))].sort();
    if (Array.isArray(event.payload?.eventKeys)) {
      const requestedKeys = [...new Set(event.payload.eventKeys.filter(validEvent))];
      const discovered = new Set(discoveredKeys);
      if (!requestedKeys.length || requestedKeys.length !== event.payload.eventKeys.length ||
          requestedKeys.some((key) => !discovered.has(key))) {
        throw new Error("Event baseline child contains invalid or undiscovered event keys");
      }
      keys = requestedKeys;
    } else {
      keys = discoveredKeys;
    }
  } else {
    const manifest = await readJson<{ year: number; complete?: boolean; teamCount?: number }>(env, "discovery/teams/" + year + ".json");
    const directory = await readJson<string[]>(env, "registry/teams/" + year + ".json");
    if (!manifest || manifest.year !== year || manifest.complete !== true || !Array.isArray(directory)) {
      throw new Error("Complete team discovery for " + year + " is missing; run season discovery first");
    }
    const discoveredKeys = [...new Set(directory.filter(validTeam))].sort();
    if (Array.isArray(event.payload?.teamKeys)) {
      const requestedKeys = [...new Set(event.payload.teamKeys.filter(validTeam))];
      const discovered = new Set(discoveredKeys);
      if (!requestedKeys.length || requestedKeys.length !== event.payload.teamKeys.length ||
          requestedKeys.some((key) => !discovered.has(key))) {
        throw new Error("Team baseline child contains invalid or undiscovered team keys");
      }
      keys = requestedKeys;
    } else {
      keys = discoveredKeys;
    }
  }
  if (!keys.length) throw new Error("No " + kind + " identities were discovered for " + year);

  // The season-level invocation only dispatches independent batches. Each child
  // registers and initializes its explicit identities without a parent wait loop.
  const isDispatcher = kind === "event"
    ? !Array.isArray(event.payload?.eventKeys)
    : !Array.isArray(event.payload?.teamKeys);
  if (isDispatcher) {
    const completedPrefix = "admin/" + kind + "-baseline-complete/" + year + "/";
    const completedKeys = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await step.do("list-completed-" + kind + "-baselines-" + completedKeys.size, () =>
        store.list({ prefix: completedPrefix, limit: 1000, includeValues: true, ...(cursor ? { cursor } : {}) }));
      for (const record of page.records ?? []) {
        const marker = record.value && typeof record.value === "object"
          ? record.value as Record<string, unknown> : {};
        const validUntil = marker.valid_until;
        const fresh = marker.readiness_version === 2 && marker.state_valid === true &&
          marker.refresh_required === false &&
          (validUntil === null || (typeof validUntil === "number" && validUntil > Date.now()));
        if (fresh) completedKeys.add(record.key.slice(completedPrefix.length).replace(/\.json$/, ""));
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const pendingKeys = keys.filter((key) => !completedKeys.has(key));
    const expectedRequestsPerEntity = kind === "event" ? 5 : 6;
    const requestBudgetPerBatch = 100;
    const chunkSize = Math.max(1, Math.floor(requestBudgetPerBatch / expectedRequestsPerEntity));
    const batches = Math.ceil(pendingKeys.length / chunkSize);
    const workflow = kind === "event" ? env.EVENT_SEASON_READINESS : env.TEAM_SEASON_READINESS;
    for (let offset = 0; offset < pendingKeys.length; offset += chunkSize) {
      const chunk = pendingKeys.slice(offset, offset + chunkSize);
      const batchNumber = Math.floor(offset / chunkSize);
      const childId = workflowId + "-batch-" + String(batchNumber).padStart(3, "0");
      await step.do("dispatch-" + kind + "-baseline-child-" + batchNumber, async () => {
        try {
          await workflow.create({
            id: childId,
            params: {
              year, requestedAt: startedAt,
              ...(kind === "event" ? { eventKeys: chunk } : { teamKeys: chunk }),
            },
          });
        } catch (error) {
          const existing = await workflow.get(childId).catch(() => null);
          if (!existing) throw error;
          const status = await existing.status();
          if (status.status === "errored" || status.status === "terminated") {
            throw new Error(kind + " baseline child " + status.status + ": " + childId);
          }
        }
        return { dispatched: chunk.length, offset, child_id: childId };
      });
    }
    const summary = {
      year, kind, entities_total: keys.length, entities_pending: pendingKeys.length,
      entities_already_complete: completedKeys.size, children_dispatched: batches, batches,
      entities_per_batch: chunkSize, expected_requests_per_entity: expectedRequestsPerEntity,
      request_budget_per_batch: requestBudgetPerBatch,
    };
    const completed = {
      ...initial, status: "completed", updated_at: Date.now(), completed_at: Date.now(),
      total: keys.length, result_chunks: 0, summary, error: null,
    };
    await step.do("persist-" + kind + "-baseline-dispatch-results", async () => {
      await store.put(prefix + "/summary.json", JSON.stringify(summary));
      await store.put(prefix + "/record.json", JSON.stringify(completed));
      await store.put("admin/workflow-runs/index/" + type + "/" + String(startedAt).padStart(16, "0") + "-" + workflowId + ".json",
        JSON.stringify({ workflow_id: workflowId, workflow_type: type, year, started_at: startedAt, completed_at: completed.completed_at, status: "completed" }));
      return completed;
    });
    return summary;
  }
  const registeredKeys = await ensureRegistered(env, kind, keys, year, step);
  const registered = keys.filter((key) => registeredKeys.includes(key));
  if (registered.length !== keys.length) throw new Error("Not all discovered " + kind + " runtimes were registered");

  const results: Array<{
    key: string; state_valid: boolean; refresh_required?: boolean; valid_until?: number | null;
    bootstrapped: boolean; already_initialized?: boolean; resource_status?: string; error?: string;
  }> = [];
  // Each entity gets its own Workflow step. Baseline bootstrap performs at
  // most two TBA requests for events, or two TBA requests plus optional
  // FRC-Colors for teams. Keep entities isolated so retries remain idempotent.
  // Persist each outcome immediately so a later failure never loses completed work.
  for (const key of registered) {
    const outcome = await step.do("bootstrap-" + kind + "-" + key, async () => {
      let result: {
        key: string; state_valid: boolean; refresh_required?: boolean; valid_until?: number | null;
        bootstrapped: boolean; already_initialized?: boolean; resource_status?: string; error?: string;
      };
      try {
        const readiness = await dispatchRuntime(env, kind, key, "readiness", {}, year);
        if (!readiness.ok) throw new Error("Readiness inspection returned HTTP " + readiness.status);
        const readinessResult = await readiness.json() as {
          state_valid?: boolean; refresh_required?: boolean; valid_until?: number | null;
        };
        if (readinessResult.state_valid === true && readinessResult.refresh_required !== true) {
          result = {
            key, state_valid: true, refresh_required: false,
            valid_until: readinessResult.valid_until ?? null,
            bootstrapped: false, already_initialized: true, resource_status: "existing",
          };
        } else {
          const bootstrapId = "season:" + workflowId + ":" + kind + ":" + year + ":" + key;
          const bundle = await acquireRuntimeBootstrap(env, kind, key, year, bootstrapId);
          const response = await dispatchRuntime(env, kind, key, "bootstrap", bundle as unknown as Record<string, unknown>, year);
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw new Error("Bootstrap handoff returned HTTP " + response.status + (detail ? ": " + detail.slice(0, 180) : ""));
          }
          const receipt = await response.json() as { resource_status?: string; accepted?: boolean };
          if (receipt.accepted !== true) throw new Error("Runtime did not confirm bootstrap acceptance");
          const resourceStatus = receipt.resource_status ?? "unknown";
          const verified = await dispatchRuntime(env, kind, key, "readiness", {}, year);
          if (!verified.ok) throw new Error("Post-bootstrap readiness returned HTTP " + verified.status);
          const verifiedBody = await verified.json() as {
            state_valid?: unknown; refresh_required?: unknown; valid_until?: number | null;
          };
          const fresh = verifiedBody.state_valid === true && verifiedBody.refresh_required !== true;
          result = {
            key, state_valid: fresh, refresh_required: !fresh,
            valid_until: verifiedBody.valid_until ?? null,
            bootstrapped: true, already_initialized: false, resource_status: resourceStatus,
          };
        }
      } catch (error) {
        result = {
          key, state_valid: false, refresh_required: true, valid_until: null, bootstrapped: false, already_initialized: false,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        };
      }
      await store.put(prefix + "/progress/" + key + ".json", JSON.stringify(result));
      if (result.state_valid && result.refresh_required !== true) {
        await store.put("admin/" + kind + "-baseline-complete/" + year + "/" + key + ".json",
          JSON.stringify({
            year, entity_key: key, kind, state_valid: true, refresh_required: false,
            readiness_version: 2, valid_until: result.valid_until ?? null, completed_at: Date.now(),
          }));
      }
      return result;
    });
    results.push(outcome);
  }

  const summary = {
    year, kind, entities_total: keys.length, entities_registered: registered.length,
    states_valid: results.filter((item) => item.state_valid).length,
    bootstrapped: results.filter((item) => item.bootstrapped).length,
    already_initialized: results.filter((item) => item.already_initialized).length,
    bootstrap_failed: results.filter((item) => !item.state_valid).length,
    partial_resource_sets: results.filter((item) => item.resource_status === "partial").length,
    failed_resource_sets: results.filter((item) => item.resource_status === "failed").length,
    readiness_errors: results.filter((item) => item.error).length,
  };
  const resultChunks = Math.ceil(results.length / 100);
  const completed = {
    ...initial, status: summary.readiness_errors || summary.failed_resource_sets ||
      summary.states_valid !== summary.entities_total ? "completed_with_errors" : "completed",
    updated_at: Date.now(), completed_at: Date.now(), total: results.length,
    result_chunks: resultChunks, summary, error: null,
  };
  await step.do("persist-season-readiness-results", async () => {
    for (let offset = 0; offset < results.length; offset += 100) {
      await store.put(prefix + "/results/" + String(Math.floor(offset / 100)).padStart(4, "0") + ".json",
        JSON.stringify({ offset, results: results.slice(offset, offset + 100) }));
    }
    await store.put(prefix + "/summary.json", JSON.stringify(summary));
    await store.put(prefix + "/record.json", JSON.stringify(completed));
    await store.put("admin/workflow-runs/index/" + type + "/" + String(startedAt).padStart(16, "0") + "-" + workflowId + ".json",
      JSON.stringify({ workflow_id: workflowId, workflow_type: type, year, started_at: startedAt, completed_at: completed.completed_at, status: completed.status }));
    return completed;
  });
  return summary;
}

export class EventSeasonReadinessWorkflow extends WorkflowEntrypoint<SeasonEnvironment, SeasonWorkflowInput> {
  async run(event: WorkflowEvent<SeasonWorkflowInput>, step: WorkflowStep): Promise<Record<string, unknown>> {
    return runSeasonReadiness(this.env, event, step, "event");
  }
}
export class TeamSeasonReadinessWorkflow extends WorkflowEntrypoint<SeasonEnvironment, SeasonWorkflowInput> {
  async run(event: WorkflowEvent<SeasonWorkflowInput>, step: WorkflowStep): Promise<Record<string, unknown>> {
    return runSeasonReadiness(this.env, event, step, "team");
  }
}

export class SeasonStatusResolverWorkflow extends WorkflowEntrypoint<SeasonEnvironment, ResolverInput> {
  async run(event: WorkflowEvent<ResolverInput>, step: WorkflowStep): Promise<Record<string, unknown>> {
    const resolved = await step.do("resolve-tba-canonical-season", async () => {
      const response = await createDiscoveryServiceClient(this.env).catalog("resolve-current-season");
      if (!response.ok) throw new Error("TBA status resolution returned HTTP " + response.status);
      const value = await response.json() as { year?: unknown; maxTeamPage?: unknown; checkedAt?: unknown; fallback?: boolean };
      if (!validYear(value.year)) throw new Error("TBA status resolver returned an invalid canonical season");
      return { year: value.year, maxTeamPage: value.maxTeamPage ?? null, checkedAt: value.checkedAt ?? Date.now(), fallback: value.fallback === true };
    });
    if (!this.env.KV_BINDING) throw new Error("Canonical season KV binding is unavailable");
    const record = { ...resolved, source: resolved.fallback ? "last-known-good" : "tba-status", resolved_at: Date.now() };
    await step.do("persist-canonical-season-kv", async () => {
      await this.env.KV_BINDING!.put("system/canonical-season.json", JSON.stringify(record));
      return record;
    });
    return record;
  }
}
