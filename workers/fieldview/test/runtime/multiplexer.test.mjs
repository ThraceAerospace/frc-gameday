import assert from "node:assert/strict";
import test from "node:test";
import { Multiplexer } from "../../src/runtime/multiplexer.ts";

class MemoryStorage {
  values = new Map();
  async get(key) { return this.values.get(key); }
  async put(key, value) { this.values.set(key, value); }
  async list({ prefix = "" } = {}) {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)));
  }
  async delete(key) { return this.values.delete(key); }
  async transaction(callback) { return callback(this); }
}

class FakeSocket {
  sent = [];
  closed = false;
  attachment = null;
  send(message) { this.sent.push(message); }
  close(code, reason) { this.closed = true; this.closeCode = code; this.closeReason = reason; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return this.attachment; }
}

test("one multiplexer deduplicates upstream event registration and filters per client", async () => {
  const storage = new MemoryStorage();
  const sockets = [];
  const pairs = [];
  const upstream = [];
  const state = {
    storage,
    acceptWebSocket(socket) { sockets.push(socket); },
    getWebSockets() { return sockets; },
  };
  const env = {
    DISCOVERY_STORAGE: {
      async get(key) { return key.startsWith("registry/runtime-events/") ? "{}" : undefined; },
    },
    RUNTIME_ADMIN_TOKEN: "service-secret",
    EVENT_RUNTIME: {
      idFromName: (name) => name,
      get: (id) => ({
        fetch: async¶»§q«^