import { DurableObjectBase } from "./durable-object-base.ts";
import type { DurableObjectStateLike, RuntimeEnvironment } from "./cloudflare.ts";

type Role = "controller" | "display";
type Attachment = { role: Role; token: string };
const PROTOCOL = "fieldview.remote.v1";
const ROLE_CLAIM_TTL_MS = 12 * 60 * 60 * 1_000;
const roleClaimKey = (role: Role) => "pair-role-claim:" + role;
const isRole = (value: string): value is Role => value === "controller" || value === "display";
const otherRole = (role: Role): Role => role === "controller" ? "display" : "controller";
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validPayload(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === "description") {
    return isRecord(value.description) &&
      ["offer", "answer", "pranswer", "rollback"].includes(String(value.description.type)) &&
      (typeof value.description.sdp === "string" || value.description.type === "rollback");
  }
  return value.kind === "candidate" && isRecord(value.candidate) &&
    (typeof value.candidate.candidate === "string" || value.candidate.candidate === null);
}

/**
 * Pair-isolated WebRTC signaling.
 *
 * Live presence is represented by hibernatable WebSockets. A short-lived
 * durable role claim prevents a different client from taking over a role after
 * a transport closes. Claims expire after twelve hours and require no¶»§q«^