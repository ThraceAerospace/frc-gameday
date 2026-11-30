import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeWorkerPreviewName,
  resolveFieldViewRuntimeUrl,
} from "./runtimeUrl.ts";

test("Vercel Preview resolves the Cloudflare Worker Preview URL from its Git branch", () => {
  assert.equal(
    resolveFieldViewRuntimeUrl({
      VERCEL: "1",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "fieldview-architecture-migration",
      NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL: "https://runtime.frc-fieldview.workers.dev",
    }),
    "https://fieldview-architecture-migration-runtime.frc-fieldview.workers.dev",
  );
});

test("Vercel Preview normalizes slash-separated Git branch names", () => {
  assert.equal(normalizeWorkerPreviewName("feature/new-dashboard"), "feature-new-dashboard");
  assert.equal(
    resolveFieldViewRuntimeUrl({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "feature/new-dashboard",
    }),
    "https://feature-new-dashboard-runtime.frc-fieldview.workers.dev",
  );
});

test("Vercel Preview fails closed when its branch is unavailable", () => {
  assert.equal(
    resolveFieldViewRuntimeUrl({
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL: "https://runtime.frc-fieldview.workers.dev",
    }),
    "",
  );
});

test("production and local development retain their explicitly configured runtime URLs", () => {
  assert.equal(
    resolveFieldViewRuntimeUrl({
      VERCEL_ENV: "production",
      VERCEL_GIT_COMMIT_REF: "main",
      NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL: "https://runtime.frc-fieldview.workers.dev",
    }),
    "https://runtime.frc-fieldview.workers.dev",
  );
  assert.equal(
    resolveFieldViewRuntimeUrl({
      NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL: "http://localhost:8787",
    }),
    "http://localhost:8787",
  );
});
