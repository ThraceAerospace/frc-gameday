import assert from "node:assert/strict";
import test from "node:test";
import { RemoteSessionRuntime } from "../../src/runtime/remote-session.ts";
import worker from "../../src/runtime/index.ts";
class MemoryStorage {
  async get(key) { return this.values.get(key); }
  values = new Map();
  async put(key, value) { this.values.set(key, structuredClone(value)); }
  async delete(key) { return this.values.delete(key); }
  async list() { return new Map(); }
  async transaction(callback) { return callback(this); }
  async setAlarm() { throw new Error("RemoteSessionRuntime must not schedule alarms"); }
  async deleteAlarm() { throw new Error("RemoteSessionRuntime must not schedule alarms"); }
}
class FakeSocket {
  sent = []; closed = false; readyState = 1; attachment = null;
  send(value) { this.sent.push(value); }
  close(code, reason) { this.closed = true; this.readyState = 3; this.closeCode = code; this.closeReason = reason; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return this.attachment; }
}
function fixture() {
  const storage = new MemoryStorage(), sockets = [], pairs = [];
  const runtime = new RemoteSessionRuntime({
    storage,
    acceptWebSocket(socket) { sockets.push(socket); },
    getWebSockets() { return sockets.filter((item) => !item.closed); },
  }, {
    webSocketPairFactory: () => { const pair = [new FakeSocket(), new FakeSocket()]; pairs.push(pair); return pair; },
    webSocketResponseFactory: () =¶»§q«^