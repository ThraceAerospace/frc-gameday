# Production integration and release validation

**Current implementation branch:** `alpha-4`  
**Production Worker:** the environment-neutral `runtime` Worker is deployed with the top-level Wrangler configuration.  
**Purpose:** track Preview integration, operational verification, and release gates for the current architecture.  
**Resource baseline:** Production uses its production D1, KV, Durable Object, Workflow, and Queue bindings; branch Previews use isolated Preview D1/KV/DO resources and remain read-only where isolated Workflow execution is unavailable.

## Objective

Validate the complete FieldView architecture across local CI, isolated Preview, and the already-deployed Production Worker. The release is ready for the next promotion only when runtime ownership boundaries, durable provider records, read projections, orchestration, and realtime data flow operate as one system.

This document is a validation gate, not permission to merge to `main` or deploy a new production version. The Alpha 4 Worker is already deployed; main-branch promotion and future production deployments remain separate operator-approved actions.

## Governing contracts

1. EventRuntime and TeamRuntime are the canonical owners of provider endpoint records for their respective scopes.
2. A first-registration initialization Workflow may perform one bounded, idempotent acquisition of the initial provider endpoint resources to reliably hydrate a newly created runtime. It persists provider endpoint records only and is not a recurring provider path.
3. After initial bootstrap, ongoing provider acquisition is performed by the owning runtime in response to explicit refresh commands. The polling coordinator selects targets and dispatches; it does not fetch providers.
4. EventState and TeamState are ephemeral normalized read projections derived from stored provider endpoint records. They are not persisted canonical publications.
5. Snapshot reads are read-only: no provider calls, runtime registration, workflow dispatch, readiness mutation, or Durable Object storage writes.
6. Workflows own durable multi-step orchestration. The polling coordinator owns lifecycle cadence, prioritization, bounded concurrency, overlap prevention, and refresh dispatch.
7. Durable Object alarm polling, provider-refresh Queue paths, Redis, R2, and browser IndexedDB normalized-state persistence are not part of the architecture. The bounded season-ingestion Queue/DLQ is the only active Queue path. The one-time SQL migration Queue/DLQ was retired from the Alpha 4 source/config after the production cutover completed.
8. Realtime is snapshot-first. The SharedWorker obtains the HTTP snapshot before subscribing to the single Multiplexer-owned `/stream`.
9. Event/team-state notifications carry the actual changed EventState snapshot or team-event patch/data, together with identity and ordering/revision metadata. Analytics publications are read through the canonical HTTP endpoint and do not use Multiplexer subscriptions. Revision-only invalidations are invalid.
10. Notifications, sequence gaps, disconnects, and reconnects never trigger hidden HTTP reads. Reconnect restores event/team subscriptions only.
11. TBA webhooks enter directly through the Worker. Remote display signaling is owned by RemoteSessionRuntime.
12. One environment-neutral Worker and one Wrangler configuration serve production and branch Previews. Preview bindings must not reach production data or Workflow instances.

## Known source-level cutover requirement

The event publication path now includes the derived EventState in the notification envelope, and the SharedWorker applies the included state by revision. The initial snapshot remains HTTP snapshot-first; subsequent event snapshot notifications must not trigger a second HTTP read. Keep the runtime notification payload and SharedWorker contract covered by integration tests.

## Gate 1 — Repository and contract validation

- Review the complete branch diff against `main`; verify that only intended product, runtime, configuration, test, and current documentation changes remain.
- Confirm there are no Redis/ioredis imports, Vercel WebSocket or webhook relays, browser provider clients, R2 bindings, provider-refresh Queue paths, or Durable Object alarm handlers/calls. Confirm the only active Queue path is the bounded season-ingestion pipeline and its DLQ. The one-time SQL storage migration pipeline has completed and its runtime code/configuration has been retired. Provider refresh must remain explicit runtime dispatch and must not use a Queue.
- Confirm provider acquisition is not duplicated after first-registration bootstrap.
- Confirm EventState/TeamState are derived from endpoint records at read time and no persisted normalized-state fallback exists.
- Confirm all state-change publications contain changed data, not revision-only invalidations.
- Confirm the SharedWorker does not issue HTTP reads in response to stream notifications, gaps, or reconnects.
- Confirm documentation and accepted ADRs describe ADR-0020 and the current single-Worker deployment topology.

## Gate 2 — Local validation

Run the repository's supported validation scripts:

```sh
npm ci
npm run typecheck
npm test
npm run lint
npm run build
npx wrangler deploy --dry-run --config workers/fieldview/wrangler.toml
```

Resolve failures before deployed Preview testing. Review warnings separately from gating failures.

## Gate 3 — Clean Preview integration

Use a clean, non-production Preview resource baseline. Preview D1 and KV must remain isolated from production. Do not bind Preview requests to production Workflows; use local execution or a separately provisioned non-production Workflow strategy where Preview Workflow bindings are unavailable.

Validate:

### Runtime creation and provider data
- Season discovery produces complete, validated event/team directories.
- First-registration workflows register the runtime and perform one bounded initial provider acquisition.
- Bootstrap is idempotent and persists endpoint payloads, validators, acquisition status, freshness, and revisions to the correct owning runtime.
- Bootstrap does not construct or persist EventState or TeamState.
- A retry cannot overwrite newer runtime data or regress revisions.
- Subsequent refreshes originate from EventRuntime/TeamRuntime, not from Workflow provider clients.

### Reads and storage
- Cold, warm, and post-eviction event/team snapshot reads derive equivalent normalized projections.
- Snapshot reads perform zero Durable Object storage writes and zero provider requests.
- Missing/unavailable/failed resources remain distinguishable from explicit null, zero, stale, and last-good data.
- Partial provider failures do not erase unrelated valid endpoint records.
- Analytics reads and discovery reads follow their own read-only contracts.

### Polling and analytics
- The polling coordinator applies lifecycle policy, provider request spacing, bounded concurrency, and overlap prevention.
- Refresh dispatch reaches only eligible EventRuntime/TeamRuntime identities.
- Analytics workflows consume versioned runtime inputs, publish only valid results, and preserve monotonic publication revisions.
- Team/event cross-runtime dependencies use explicit references and do not duplicate canonical aggregates.

### Realtime
- The browser obtains the HTTP snapshot before the single shared `/stream` connection.
- Event snapshot updates carry the changed EventState data.
- Team-event updates carry the changed patch/data and owning scope.
- Analytics publications are read over HTTP; they are not Multiplexer notifications.
- The SharedWorker applies ordered messages and rejects duplicates/out-of-order revisions.
- No event/team notification, acknowledgement, sequence gap, disconnect, or reconnect causes a hidden HTTP snapshot read. Analytics is refreshed only on page load or explicit user refresh.
- Reconnect restores subscriptions only.

### Other runtime surfaces
- TBA webhook HMAC verification uses the raw request body and routes changes to the correct EventRuntime.
- RemoteSessionRuntime pairing, signaling, reconnect, and cleanup work.
- Admin authentication, operational controls, and Workflow status reflect the actual runtime lifecycle.
- D1, KV, and Durable Object usage remains within the approved operational budget.

Do not point public users or production TBA webhooks at Preview.

## Gate 4 — Production readiness review

- Review Preview evidence and the final Wrangler configuration.
- Confirm production D1/KV/DO/Workflow bindings and migration plan.
- Confirm secrets, Cloudflare Access policy, administrator authorization, and webhook destination.
- Confirm the Vercel frontend runtime URL and frontend environment configuration.
- Review provider rate budgets, Durable Object write behavior, Workflow concurrency, and operational monitoring.
- Confirm clean bootstrap and rollback/recovery procedures.
- Obtain explicit approval for merge and separately for production deployment.

## Gate 5 — Main-branch promotion and release cutover

After all gates pass:

1. Review the complete `alpha-4` to `main` diff and resolve all release-blocking findings.
2. Merge to `main` only with explicit approval.
3. Confirm production D1 schema, Durable Object namespaces, Workflow bindings, Queue bindings, secrets, and Access policy remain aligned with the reviewed Wrangler configuration.
4. Deploy the single `runtime` Worker only when separately approved; use the top-level Wrangler configuration.
5. Confirm direct TBA webhook delivery and the Vercel frontend's production runtime URL.
6. Run post-promotion smoke checks for discovery, event/team snapshots, realtime updates, analytics, webhooks, and remote sessions.

Do not combine merge approval with deployment approval. Do not preserve retired infrastructure merely for compatibility.

## Remediation notes — branch review

The following source-level hardening was applied during the deep audit:

- Event snapshot notifications now carry the changed EventState under `data.state`; the SharedWorker already validates and applies that shape without fetching a second snapshot.
- Public Multiplexer subscriptions are limited per connection, connection count is bounded, subscription frames are size-limited, event keys have a bounded format, and subscriptions are admitted only for runtime event markers created by discovery/readiness.
- Remote display role claims are retained for twelve hours, preventing a different token from taking over a role after the original socket disconnects. This remains a pairing-code based flow; edge rate limiting and stronger pairing-code entropy should be reviewed before exposing remote display broadly.
- Late failed/unavailable provider responses from an older validator generation are ignored rather than marking a newer successful representation stale.
- A successful TBA matches response is treated as the complete match collection, while already completed match results are still protected from provider regressions.
- TBA webhook ingress rejects missing signatures before reading the body and enforces the 1 MB cap while streaming the request body. Verification secrets are no longer written to logs, and the handler waits for required runtime/workflow dispatch before acknowledging.
- Public event routes now forward `If-None-Match` and expose `ETag` through CORS, enabling browser conditional requests.
- Discovery record values are capped at 1.9 MB to stay below D1's 2 MB row limit.
- Raw diagnostic JSON/HAR captures were removed from the branch tip; do not re-add unsanitized network captures.

The following are still deployment/integration gates rather than code-only changes:

- Apply migrations to the isolated Preview D1 database before using the Preview Worker.
- Provision a non-production Workflow strategy; Preview must not bind to production Workflow instances.
- Correct the Cloudflare Access Preview application so it protects admin paths only, not the entire Preview Worker hostname.
- Run an authenticated Cloudflare Preview integration pass covering public routes, WSS, workflows, and the Vercel Preview runtime URL.
- Model and load-test total Workflow steps and per-instance subrequests against the account's actual plan limits.
- Configure edge-level rate limiting for remote pairing attempts and evaluate TURN relay support.
- Review the historical commits containing the removed diagnostic captures; deleting them from the branch tip does not rewrite Git history.
