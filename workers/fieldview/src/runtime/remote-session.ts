import { DurableObjectBase } from "./durable-object-base.ts";
import { SqliteRuntimeStore } from "./sqlite-runtime-store.ts";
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
 * a transport closes. Claims expire after twelve hours and require no alarms.
 */
export class RemoteSessionRuntime extends DurableObjectBase {
  private readonly state: DurableObjectStateLike;
  private readonly storage: SqliteRuntimeStore;
  private readonly env: RuntimeEnvironment;
  constructor(state: DurableObjectStateLike, env: RuntimeEnvironment) {
    super(state, env);
    this.state = state;
    this.storage = new SqliteRuntimeStore(state.storage);
    this.storage.initialize();
    this.env = env;
  }

  private authorized(request: Request): boolean {
    return Boolean(this.env.RUNTIME_ADMIN_TOKEN) &&
      request.headers.get("Authorization") === "Bearer " + this.env.RUNTIME_ADMIN_TOKEN;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/internal/admin/storage/migrate" && request.method === "POST") {
      if (!this.authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
      return Response.json(await this.storage.migrateLegacyRecords());
    }
    if (url.pathname !== "/connect" || request.method !== "GET") {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "WebSocket upgrade required" }, { status: 426 });
    }
    const code = url.searchParams.get("code") ?? "";
    const roleValue = url.searchParams.get("role") ?? "";
    if (!/^\d{6}$/.test(code) || !isRole(roleValue)) {
      return Response.json({ error: "Invalid remote session" }, { status: 400 });
    }
    const role = roleValue;
    const protocols = (request.headers.get("Sec-WebSocket-Protocol") ?? "")
      .split(",").map((item) => item.trim()).filter(Boolean);
    const token = protocols.find((item) => item.startsWith("token."))?.slice(6) ?? "";
    if (!protocols.includes(PROTOCOL) || !protocols.includes("role." + role) ||
        !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) {
      return Response.json({ error: "Invalid remote session credentials" }, { status: 401 });
    }
    if (!this.state.acceptWebSocket || !this.state.getWebSockets) {
      return Response.json({ error: "Hibernatable WebSockets are unavailable" }, { status: 501 });
    }

    // A DO processes these fetch events serially, so the claim read/put is an
    // atomic first-claim operation with respect to other connection requests.
    const now = Date.now();
    const storedClaim = await this.storage.get<{ token: string; expiresAt: number }>(roleClaimKey(role));
    const active = this.activeSockets().find((socket) => this.attachment(socket)?.role === role);
    if (active && this.attachment(active)?.token !== token) {
      return Response.json({ error: "This remote role is already connected" }, { status: 409 });
    }
    if (storedClaim && storedClaim.expiresAt > now && storedClaim.token !== token) {
      return Response.json({ error: "This remote role is already paired" }, { status: 409 });
    }
    await this.storage.put(roleClaimKey(role), {
      token,
      expiresAt: now + ROLE_CLAIM_TTL_MS,
    });
    if (active) {
      try { active.close(1000, "Replaced by reconnect"); } catch { /* already closed */ }
    }

    const pair = this.env.webSocketPairFactory
      ? this.env.webSocketPairFactory()
      : new (globalThis as typeof globalThis & {
          WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };
        }).WebSocketPair();
    const server = pair[1] as WebSocket & { serializeAttachment?: (value: unknown) => void };
    if (!server.serializeAttachment) {
      return Response.json({ error: "WebSocket attachments are unavailable" }, { status: 501 });
    }
    server.serializeAttachment({ role, token } satisfies Attachment);
    this.state.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "connected", role }));

    const other = otherRole(role);
    if (this.hasRole(other)) {
      server.send(JSON.stringify({ type: "peer-ready" }));
      this.sendToRole(other, { type: "peer-ready" });
    }
    return this.env.webSocketResponseFactory
      ? this.env.webSocketResponseFactory(pair[0])
      : new Response(null, {
          status: 101,
          headers: { "Sec-WebSocket-Protocol": PROTOCOL },
          webSocket: pair[0],
        } as ResponseInit & { webSocket: WebSocket });
  }

  private attachment(socket: WebSocket): Attachment | null {
    const value = (socket as WebSocket & { deserializeAttachment?: () => unknown }).deserializeAttachment?.();
    return isRecord(value) && isRole(String(value.role)) && typeof value.token === "string"
      ? { role: value.role as Role, token: value.token } : null;
  }

  private activeSockets(): WebSocket[] {
    return (this.state.getWebSockets?.() ?? []).filter((socket) => socket.readyState === 1);
  }

  private hasRole(role: Role): boolean {
    return this.activeSockets().some((socket) => this.attachment(socket)?.role === role);
  }

  private sendToRole(role: Role, message: unknown): void {
    const serialized = JSON.stringify(message);
    for (const socket of this.activeSockets()) {
      if (this.attachment(socket)?.role !== role) continue;
      try { socket.send(serialized); } catch {
        try { socket.close(1011, "Delivery failed"); } catch { /* already closed */ }
      }
    }
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = this.attachment(socket);
    if (!attachment) {
      try { socket.close(1008, "Invalid session"); } catch { /* closed */ }
      return;
    }
    let body: unknown;
    try {
      const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
      if (raw.length > 96_000) throw new Error("Message too large");
      body = JSON.parse(raw);
    } catch {
      try { socket.close(1009, "Invalid or oversized message"); } catch { /* closed */ }
      return;
    }
    // A hibernated/closed socket may still deliver a queued event in edge
    // cases; confirm it remains an accepted participant before forwarding.
    if (!this.hasRole(attachment.role) ||
        !this.activeSockets().some((candidate) =>
          candidate === socket && this.attachment(candidate)?.token === attachment.token)) {
      try { socket.close(1008, "Session is no longer active"); } catch { /* closed */ }
      return;
    }
    if (!isRecord(body) || body.type !== "signal" ||
        body.target !== otherRole(attachment.role) || !validPayload(body.payload)) {
      try { socket.close(1008, "Invalid signaling message"); } catch { /* closed */ }
      return;
    }
    this.sendToRole(otherRole(attachment.role), { type: "signal", payload: body.payload });
  }

  // Hibernation API lifecycle callbacks are intentionally storage-free.
  async webSocketClose(_socket: WebSocket): Promise<void> {}
  async webSocketError(_socket: WebSocket): Promise<void> {}
}
