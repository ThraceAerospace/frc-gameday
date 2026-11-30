/**
 * Shared platform-independent endpoint state transitions for EventRuntime and TeamRuntime.
 * Cloudflare storage adapters persist these values and run transitions inside
 * short transactions. This module has no provider, domain, or platform imports.
 */
export type EndpointDataStatus = "unknown" | "available" | "stale" | "unavailable" | "failed";

export interface EndpointState<T> {
  endpoint: string;
  /** Availability of the retained representation, distinct from its value. */
  status: EndpointDataStatus;
  /** Latest locally reconciled representation, including accepted webhook updates. */
  data: T | null;
  /** Exact latest HTTP representation validated by etag; webhooks never modify it. */
  providerData: T | null;
  etag: string | null;
  lastFetchedAt: number | null;
  expiresAt: number | null;
  revision: number;
  /** Advances on each accepted 200 to fence concurrent polls; independent of canonical revision. */
  validatorRevision: number;
  lastAttemptAt: number | null;
  lastWebhookAt: number | null;
}

export type PollResponse<T> =
  | { status: "modified"; data: T; etag: string | null; expiresAt: number | null }
  | { status: "not-modified"; expiresAt: number | null }
  | { status: "unavailable" }
  | { status: "failed" };

function stableCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableCanonicalValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return O¶»§q«^