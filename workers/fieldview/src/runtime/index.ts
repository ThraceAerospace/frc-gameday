import { EventRuntime } from "./event-runtime.ts";
import { Multiplexer } from "./multiplexer.ts";
import { RemoteSessionRuntime } from "./remote-session.ts";
import { TeamRuntime } from "./team-runtime.ts";
import { DiscoveryService } from "./discovery-service.ts";
import { createDiscoveryServiceClient } from "../jobs/discovery-client.ts";
import type { RuntimeEnvironment } from "./cloudflare.ts";
import { verifyTbaWebhookHmac } from "./webhook-auth.ts";
import { isCloudflareAccessAdmin } from "./access-auth.ts";
import { dispatchRuntime } from "./runtime-dispatch.ts";
import { normalizeFieldViewEvent } from "../../../../packages/domain/src/normalization/event.ts";
import { dispatchRuntimeRefresh, dispatchRuntimeRefreshBatch, type RuntimeRefreshTarget } from "./runtime-refresh.ts";
import { AnalyticsExecutionRepository } from "../jobs/analytics-executions.ts";

export { EventRuntime, Multiplexer, RemoteSessionRuntime, TeamRuntime };

async function createEventAnalyticsWorkflow(
  env: RuntimeEnvironment,
  input: {
    workflowId: string;
    eventKey: string;
    affectedTeamKeys: string[] | null;
    requestedAt: number;
    retryKey: string;
    attempt?: number;
  },
): Promise<void> {
  const workflow = env.EVENT_ANALYTICS_WORKFLOW;
  if (!workflow) throw new Error("Event analytics Workflow is unavailable");
  const repository = AnalyticsExecutionRepository.fromEnvironment(env);
  const executionId = input.eventKey + "-" + input.retryKey;
  await repository.start({
    ¶»§q«^