import type { WorkflowStep } from "cloudflare:workers";
import { STATBOTICS_ENDPOINTS } from "../../../../packages/providers/statbotics/src/endpoints.ts";
import { eventResourceEndpoints } from "../runtime/event-runtime.ts";
import { teamResourceEndpoints } from "../runtime/team-runtime.ts";
import type { RuntimeEnvironment } from "../runtime/cloudflare.ts";
import { dispatchRuntime } from "../runtime/runtime-dispatch.ts";
import { createDiscoveryServiceClient } from "./discovery-client.ts";

export type SeasonIngestPhase = "event" | "team";

export interface SeasonIngestQueueMessage {
  version: 1;
  workflow_id: string;
  job_id: string;
  year: number;
  phase: SeasonIngestPhase;
  batch_id: string;
  event_type: string;
  keys: string[];
}

export interface SeasonIngestQueueBinding {
  sendBatch(messages: Array<{ body: SeasonIngestQueueMessage }>): Promise<unknown>;
}

export interface SeasonIngestQueueConsumerMessage {
  body: unknown;
  attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface SeasonIngestQueueBatch {
  queue: string;
  messages: readonly SeasonIngestQueueConsumerMessage[];
}

export interface SeasonIngestQueueEnvironment extends RuntimeEnvironment {
  SEASON_INGEST_QUEUE: SeasonIngestQueueBinding;
  SEASON_DISCOVERY: Workflow;
}

interface SeasonIngestCompletion {
  workflow_id: string;
  job_id: string;
  year: number;
  phase: SeasonIngestPhase;
  batch_id: string;
  success: boolean;
  completed_keys: string[];
  failed_keys: Array<{ key: string; error: string }>;
  unavailable_resources: number;
}

// Keep each message below the 100-request provider budget: six events use
// at most 78 provider requests; ten teams use at most 70. The single Queue
// consumer serializes messages so this budget is not multiplied by fan-out.
const EVENT_KEYS_PER_MESSAGE = 6;
const TEAM_KEYS_PER_MESSAGE = 10;
const MAX_DELIVERIES = 6;
const DEAD_LETTER_QUEUE = "fieldview-season-ingest-dlq";

function validMessage(value: unknown): value is SeasonIngestQueueMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return item.version === 1 &&
    typeof item.workflow_id === "string" && item.workflow_id.length > 0 && item.workflow_id.length <= 100 &&
    typeof item.job_id === "string" && item.job_id.length > 0 && item.job_id.length <= 100 &&
    Number.isInteger(item.year) && Number(item.year) >= 1992 && Number(item.year) <= 2200 &&
    (item.phase === "event" || item.phase === "team") &&
    typeof item.batch_id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(item.batch_id) &&
    typeof item.event_type === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(item.event_type) &&
    Array.isArray(item.keys) && item.keys.length > 0 && item.keys.length <= 10 &&
    item.keys.every((key) => typeof key === "string" && (
      item.phase === "event"
        ? key.startsWith(String(item.year)) && /^[0-9]{4}[a-zA-Z0-9_-]+$/.test(key)
        : /^frc[0-9]+$/.test(key)
    ));
}

function progressKey(year: number, phase: SeasonIngestPhase, key: string): string {
  return `admin/season-ingest-complete/${year}/${phase}/${key}.json`;
}

function failureKey(year: number, phase: SeasonIngestPhase, key: string): string {
  return `admin/season-ingest-failures/${year}/${phase}/${key}.json`;
}

async function hydrateEntity(
  env: SeasonIngestQueueEnvironment,
  message: SeasonIngestQueueMessage,
  key: string,
): Promise<number> {
  const store = createDiscoveryServiceClient(env);
  const previousProgress = await store.get<{ unavailable_resources?: string[] }>(
    progressKey(message.year, message.phase, key),
  );
  if (previousProgress !== null) return previousProgress.unavailable_resources?.length ?? 0;

  if (message.phase === "event") {
    const registered = await dispatchRuntime(env, "event", key, "register", {}, message.year);
    if (!registered.ok) {
      throw new Error(`EventRuntime registration for ${key} returned HTTP ${registered.status}`);
    }
  } else {
    if (!env.TEAM_RUNTIME) throw new Error("TeamRuntime namespace is unavailable");
    const stub = env.TEAM_RUNTIME.get(env.TEAM_RUNTIME.idFromName(key));
    const registered = await stub.fetch(new Request("https://team-runtime/register", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RUNTIME_ADMIN_TOKEN,
        "X-FieldView-Team-Key": key,
      },
    }));
    if (!registered.ok) {
      throw new Error(`TeamRuntime registration for ${key} returned HTTP ${registered.status}`);
    }
    const registryKey = "registry/runtime-teams/" + key + ".json";
    if (await store.get(registryKey) === null) {
      await store.put(registryKey, JSON.stringify({
        year: message.year, registered_at: Date.now(), source: "season-ingest",
      }));
    }
  }

  const endpoints = message.phase === "event"
    ? [
        ...eventResourceEndpoints(key),
        STATBOTICS_ENDPOINTS.matches({ event: key }, 1000, 0),
      ]
    : teamResourceEndpoints(key, message.year).map((resource) => resource.endpoint);

  const response = await dispatchRuntime(env, message.phase, key, "refresh", { endpoints }, message.year);
  const result = await response.json().catch(() => null) as {
    results?: Array<{ endpoint?: string; success?: boolean; status?: string; last_error?: string | null }>;
    failed_endpoints?: string[];
  } | null;
  if (!Array.isArray(result?.results) || result.results.length !== endpoints.length) {
    throw new Error(`${message.phase} resource hydration for ${key} returned an incomplete result set`);
  }
  const receivedEndpoints = new Set(result.results.map((item) => item.endpoint).filter((endpoint): endpoint is string =>
    typeof endpoint === "string",
  ));
  const missingEndpoints = endpoints.filter((endpoint) => !receivedEndpoints.has(endpoint));
  const failed = result.results.filter((item) =>
    item.success !== true && item.status !== "unavailable",
  );
  if (!response.ok || failed.length > 0 || missingEndpoints.length > 0) {
    const detail = [
      ...failed.map((item) => item.endpoint + ": " + (item.last_error ?? item.status ?? "failed")),
      ...missingEndpoints.map((endpoint) => endpoint + ": missing result"),
    ].join("; ");
    throw new Error(
      `${message.phase} resource hydration for ${key} returned HTTP ${response.status}` +
      (detail ? `: ${detail.slice(0, 350)}` : ""),
    );
  }

  const unavailableResources = (result?.results ?? [])
    .filter((item) => item.status === "unavailable")
    .map((item) => item.endpoint);
  await store.put(progressKey(message.year, message.phase, key), JSON.stringify({
    year: message.year, kind: message.phase, entity_key: key,
    resource_count: endpoints.length, hydrated_at: Date.now(),
    unavailable_resources: unavailableResources,
  }));
  const previousFailure = await store.get(failureKey(message.year, message.phase, key));
  if (previousFailure !== null) {
    await store.put(failureKey(message.year, message.phase, key), JSON.stringify({
      year: message.year, kind: message.phase, entity_key: key, status: "recovered", recovered_at: Date.now(),
    }));
  }
  return unavailableResources.length;
}

export async function dispatchAndWaitForSeasonIngestPhase(
  env: SeasonIngestQueueEnvironment,
  step: WorkflowStep,
  input: {
    workflowId: string;
    jobId: string;
    year: number;
    phase: SeasonIngestPhase;
    keys: string[];
  },
): Promise<{ total: number; completed: number; failed: number; unavailable: number }> {
  const keys = [...new Set(input.keys)].sort();
  if (keys.length === 0) throw new Error("Season " + input.phase + " ingestion has no entity keys");
  const validKeys = keys.every((key) => input.phase === "event"
    ? key.startsWith(String(input.year)) && /^[0-9]{4}[a-zA-Z0-9_-]+$/.test(key)
    : /^frc[0-9]+$/.test(key));
  if (!validKeys) throw new Error("Season " + input.phase + " ingestion contains an invalid entity key");
  const chunkSize = input.phase === "event" ? EVENT_KEYS_PER_MESSAGE : TEAM_KEYS_PER_MESSAGE;
  const chunks: string[][] = [];
  for (let offset = 0; offset < keys.length; offset += chunkSize) {
    chunks.push(keys.slice(offset, offset + chunkSize));
  }
  const messages: SeasonIngestQueueMessage[] = chunks.map((keys, index) => ({
    version: 1,
    workflow_id: input.workflowId,
    job_id: input.jobId,
    year: input.year,
    phase: input.phase,
    batch_id: input.phase + "-" + String(index).padStart(4, "0"),
    event_type: "season-ingest-" + input.phase + "-" + String(index).padStart(4, "0"),
    keys,
  }));

  await step.do("enqueue-season-ingest-" + input.phase + "-batches", async () => {
    for (let offset = 0; offset < messages.length; offset += 100) {
      await env.SEASON_INGEST_QUEUE.sendBatch(
        messages.slice(offset, offset + 100).map((body) => ({ body })),
      );
    }
    return { batches: messages.length, entities: keys.length };
  });

  const workflowStep = step as WorkflowStep & {
    waitForEvent<T>(
      name: string,
      options: { type: string; timeout?: string },
    ): Promise<{ payload: T }>;
  };
  const completions: SeasonIngestCompletion[] = [];
  for (const message of messages) {
    const completion = await workflowStep.waitForEvent<SeasonIngestCompletion>(
      "wait-for-" + message.batch_id,
      { type: message.event_type, timeout: "24 hours" },
    );
    if (completion.payload.batch_id !== message.batch_id ||
        completion.payload.phase !== input.phase ||
        completion.payload.job_id !== input.jobId ||
        completion.payload.workflow_id !== input.workflowId) {
      throw new Error("Received a mismatched season-ingest Queue completion for " + message.batch_id);
    }
    completions.push(completion.payload);
  }
  const failed = completions.flatMap((completion) => completion.failed_keys);
  const completed = completions.reduce((total, completion) => total + completion.completed_keys.length, 0);
  if (failed.length > 0 || completions.some((completion) => !completion.success)) {
    throw new Error(
      `Season ${input.phase} hydration incomplete: ${completed}/${input.keys.length} completed; ` +
      failed.map((item) => item.key + ": " + item.error).join("; ").slice(0, 700),
    );
  }
  return {
    total: keys.length,
    completed,
    failed: 0,
    unavailable: completions.reduce((total, completion) => total + completion.unavailable_resources, 0),
  };
}

async function consumeSeasonIngestDeadLetters(
  batch: SeasonIngestQueueBatch,
  env: SeasonIngestQueueEnvironment,
): Promise<void> {
  const store = createDiscoveryServiceClient(env);
  for (const message of batch.messages) {
    if (!validMessage(message.body)) {
      message.ack();
      continue;
    }
    const payload = message.body;
    const completedKeys: string[] = [];
    const failedKeys: Array<{ key: string; error: string }> = [];
    let unavailableResources = 0;
    for (const key of payload.keys) {
      const progress = await store.get<{ unavailable_resources?: string[] }>(progressKey(payload.year, payload.phase, key));
      if (progress !== null) {
        completedKeys.push(key);
        unavailableResources += progress.unavailable_resources?.length ?? 0;
        continue;
      }
      const error = "Queue delivery exhausted retries and reached the dead-letter queue";
      failedKeys.push({ key, error });
      await store.put(failureKey(payload.year, payload.phase, key), JSON.stringify({
        year: payload.year, kind: payload.phase, entity_key: key,
        status: "dead_lettered", error, failed_at: Date.now(),
      }));
    }
    try {
      const workflowBinding = env.SEASON_DISCOVERY as unknown as {
        get(id: string): Promise<{
          sendEvent(event: { type: string; payload: unknown }): Promise<void>;
        }>;
      };
      const workflow = await workflowBinding.get(payload.workflow_id);
      await workflow.sendEvent({
        type: payload.event_type,
        payload: {
          workflow_id: payload.workflow_id,
          job_id: payload.job_id,
          year: payload.year,
          phase: payload.phase,
          batch_id: payload.batch_id,
          success: failedKeys.length === 0,
          completed_keys: completedKeys,
          failed_keys: failedKeys,
          unavailable_resources: unavailableResources,
        } satisfies SeasonIngestCompletion,
      });
      if (failedKeys.length > 0) {
        console.error("[SEASON_INGEST_QUEUE] Batch dead-lettered", JSON.stringify({
          job_id: payload.job_id, phase: payload.phase, batch_id: payload.batch_id,
          completed: completedKeys.length, failed: failedKeys.length,
          failed_keys: failedKeys.map((item) => item.key),
        }));
      }
    } catch (error) {
      console.error("[SEASON_INGEST_QUEUE] Unable to notify Workflow from DLQ", JSON.stringify({
        job_id: payload.job_id, phase: payload.phase, batch_id: payload.batch_id,
        attempts: message.attempts,
        error: error instanceof Error ? error.message : String(error),
      }));
      if (message.attempts < MAX_DELIVERIES) {
        message.retry({ delaySeconds: 60 });
        continue;
      }
    }
    message.ack();
  }
}

export async function consumeSeasonIngestQueue(
  batch: SeasonIngestQueueBatch,
  env: SeasonIngestQueueEnvironment,
): Promise<void> {
  if (batch.queue === DEAD_LETTER_QUEUE) {
    await consumeSeasonIngestDeadLetters(batch, env);
    return;
  }
  const store = createDiscoveryServiceClient(env);
  for (const message of batch.messages) {
    if (!validMessage(message.body)) {
      console.error("[SEASON_INGEST_QUEUE] Invalid queue message", JSON.stringify({ queue: batch.queue }));
      message.ack();
      continue;
    }
    const payload = message.body;
    const completedKeys: string[] = [];
    let failure: { key: string; error: string } | null = null;
    let unavailableResources = 0;
    try {
      for (const key of payload.keys) {
        try {
          unavailableResources += await hydrateEntity(env, payload, key);
          completedKeys.push(key);
        } catch (error) {
          failure = {
            key,
            error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
          };
          break;
        }
      }
      if (failure && message.attempts < MAX_DELIVERIES) {
        console.warn("[SEASON_INGEST_QUEUE] Retrying entity batch", JSON.stringify({
          job_id: payload.job_id, phase: payload.phase, batch_id: payload.batch_id,
          attempts: message.attempts, failed_key: failure.key, error: failure.error,
        }));
        message.retry({ delaySeconds: 60 });
        continue;
      }

      const completedSet = new Set(completedKeys);
      const failedKeys = failure
        ? payload.keys.filter((key) => !completedSet.has(key)).map((key) => ({
            key,
            error: key === failure!.key
              ? failure!.error
              : "Not attempted because an earlier entity in this batch exhausted retries",
          }))
        : [];
      for (const item of failedKeys) {
        await store.put(failureKey(payload.year, payload.phase, item.key), JSON.stringify({
          year: payload.year, kind: payload.phase, entity_key: item.key,
          status: item.key === failure?.key ? "failed" : "blocked",
          error: item.error, attempts: message.attempts, failed_at: Date.now(),
        }));
      }
      const completion: SeasonIngestCompletion = {
        workflow_id: payload.workflow_id,
        job_id: payload.job_id,
        year: payload.year,
        phase: payload.phase,
        batch_id: payload.batch_id,
        success: failedKeys.length === 0,
        completed_keys: completedKeys,
        failed_keys: failedKeys,
        unavailable_resources: unavailableResources,
      };
      const workflowBinding = env.SEASON_DISCOVERY as unknown as {
        get(id: string): Promise<{
          sendEvent(event: { type: string; payload: unknown }): Promise<void>;
        }>;
      };
      const workflow = await workflowBinding.get(payload.workflow_id);
      await workflow.sendEvent({ type: payload.event_type, payload: completion });
      console.info("[SEASON_INGEST_QUEUE] Batch complete", JSON.stringify({
        job_id: payload.job_id, phase: payload.phase, batch_id: payload.batch_id,
        completed: completedKeys.length, failed: failedKeys.length,
        unavailable_resources: unavailableResources,
      }));
      message.ack();
    } catch (error) {
      console.error("[SEASON_INGEST_QUEUE] Consumer delivery failed", JSON.stringify({
        job_id: payload.job_id, phase: payload.phase, batch_id: payload.batch_id,
        attempts: message.attempts, error: error instanceof Error ? error.message : String(error),
      }));
      message.retry({ delaySeconds: 60 });
    }
  }
}
