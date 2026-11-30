# Cloudflare Worker Preview

The `fieldview-architecture-migration` Preview is isolated from the Production `runtime` Worker.

## Resources

- Worker Preview: `https://fieldview-architecture-migration-runtime.frc-fieldview.workers.dev`
- D1: `fieldview-d1-test` (separate database; `0001_initial.sql` is applied)
- KV: `fieldview-kv-test` (separate namespace)
- Durable Objects: Cloudflare provisions Preview-specific namespaces for the Preview deployment.
- Cloudflare Access protects only `/admin*` and `/internal/admin/*`; public routes remain public.

## Deliberate Workflow boundary

Cloudflare Preview Workflow bindings refer to existing Workflow deployments. Binding a Workflow owned by `runtime` would run its code with that Worker's Production bindings, so this Preview intentionally has **no Workflow bindings**.

Until a separate Workflow executor can be isolated without introducing another Worker deployment, Preview is read-only:

- Public snapshots and the shared WSS stream can be exercised.
- Admin mutations, polling dispatch, TBA webhook ingestion, and internal Workflow dispatch return HTTP 503 with `code: preview_read_only`.
- Workflow-backed status/inspection requests return HTTP 503 with `code: preview_workflows_unavailable`.
- Scheduled Workflow dispatch is disabled.

Do not add `[previews.workflows.bindings]` entries pointing at Production Workflows.

## Vercel Preview runtime URL

The Next.js build resolves `NEXT_PUBLIC_FIELDVIEW_RUNTIME_URL` from Vercel's system environment:

- Production deployments keep the configured Production runtime URL.
- Vercel Preview deployments use `VERCEL_GIT_COMMIT_REF` to select the matching Cloudflare Worker Preview stable URL: `https://<branch-name>-runtime.frc-fieldview.workers.dev`.
- Branch names are normalized to lowercase DNS-safe slugs (non-alphanumeric runs become hyphens).
- If Vercel does not provide a branch name, Preview runtime resolution fails closed to an empty URL rather than falling back to Production.

This is build-time configuration, so every Vercel deployment gets the runtime origin for the branch that triggered that deployment. Cloudflare's Preview deployment URL with the random deployment ID is not used; use the stable Preview URL for the branch.

## Deploy this branch Preview

From the repository root, after checking out `fieldview-architecture-migration`:

```sh
npm run preview:worker
```

This builds the Cloudflare admin assets and runs Wrangler Preview with the single `workers/fieldview/wrangler.toml` configuration. It does not deploy the Production Worker.

## Post-deployment verification

1. Confirm the Preview root and public event snapshot routes are reachable without Access login.
2. Confirm `/admin` redirects through Cloudflare Access and the admin API validates the Access JWT.
3. Confirm `/internal/admin/*` is protected by Access.
4. Confirm a POST to `/internal/admin/operations`, `/internal/workflows/dispatch`, `/internal/polling/refresh`, or `/webhooks/tba` returns 503 with `preview_read_only`.
5. Confirm the public `/stream` WebSocket handshake works and can subscribe only to ready Preview runtimes.
6. Confirm Production D1, KV, Durable Objects, and Workflow instance counts do not change during Preview testing.

The Vercel Preview frontend should use this Preview URL as its runtime base URL for integration testing.
