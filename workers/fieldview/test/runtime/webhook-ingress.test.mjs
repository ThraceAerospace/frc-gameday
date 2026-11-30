import assert from "node:assert/strict";
import test from "node:test";
import worker from "../../src/runtime/index.ts";


async function invokeWebhook(request, env) {
  const background = [];
  const response = await worker.fetch(request, env, { waitUntil: (promise) => background.push(promise) });
  await Promise.all(background);
  return response;
}

async function sign(secret, body) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, body);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function environment(onForward) {
  const records = new Map();
  return {
    records,
    TBA_API_KEY: "api-key",
    TBA_WEBHOOK_SECRET: "webhook-secret",
    RUNTIME_ADMIN_TOKEN: "runtime-token",
    DISCOVERY_STORAGE: {
      async get(key) { return records.get(key); },
      async put(key, value) { records.set(key, String(value)); },
      async list({ prefix = "", startAfter = "", limit = 1000 } = {}) {
        return new Map([...records.entries()]
          .filter(([key]) => key.startsWith(prefix) && key > startAfter)
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(0, limit));
      },
      async delete(key) { return records.delete(key); },
    },
    EVENT_RUNTIME: {
      idFromName: (name) => name,
      get: (id) => ({ fetch: onForward(id) }),
    },
  };¶»§q«^