import { DurableObjectBase } from "./durable-object-base.ts";
import type { DurableObjectStateLike, RuntimeEnvironment } from "./cloudflare.ts";
import { createDiscoveryServiceClient } from "../jobs/discovery-client.ts";

type Topic = "event-state" | "analytics";
type Subscription = { topic: Topic; event_key: string };
type SocketAttachment = { clientId: string };

const EVENT_KEY_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const MAX_SUBSCRIPTIONS_PER_CLIENT = 16;
const MAX_CONNECTIONS_PER_MULTIPLEXER = 64;
const MAX_SUBSCRIPTION_MESSAGE_BYTES = 2_048;
const CLIENT_PREFIX = "client:";
const TOPIC_PREFIX = "topic:";
const REGISTRATION_PREFIX = "registration-generation:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function subscriptionKey(subscription: Subscription): string {
  return TOPIC_PREFIX + subscription.topic + ":" + subscription.event_key;
}
function sameSubscription(a: Subscription, b: Subscription): boolean {
  return a.topic === b.topic && a.event_key === b.event_key;
}

/**
 * One shared browser WebSocket multiplexer. It owns connection and subscription
 * routing only; EventRuntime and the analytics publisher own canonical data.
 */
export class Multiplexer extends DurableObjectBase {
  private readonly state: DurableObjectStateLike;
  private readonly env: RuntimeEnvironment;

  constructor(state: DurableObjectStateLike, env: RuntimeEnvironment) {
    super(state,¶»§q«^