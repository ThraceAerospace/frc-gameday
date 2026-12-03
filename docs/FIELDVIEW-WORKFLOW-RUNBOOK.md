# FieldView Workflow Operations Runbook

> **Scope:** The environment-neutral `runtime` Worker architecture.
>
> **Source of truth:** Workflow registrations and schedules are defined in `workers/fieldview/wrangler.toml`; implementation lives under `workers/fieldview/src/jobs/`. Re-check those files when this runbook and the deployed Worker disagree.

This runbook explains what each Cloudflare Workflow does, how the workflows relate, when operators should use them, and how to diagnose common failures.

## 1. Operating model

FieldView separates application orchestration from data ownership:

- **Season Discovery** is the single season-ingestion Workflow. It discovers the event directory, registers and hydrates every event runtime, then discovers the team directory and registers and hydrates every team runtime.
- **Event Season Readiness** and **Team Season Readiness** remain separate, explicitly triggerable recovery/inspection operations; they are not dispatched by season ingestion.
- **Polling Coordinator** dispatches recurring refresh work; EventRuntime and TeamRuntime own provider acquisition and their canonical runtime state.
- **Coverage Audit** measures completeness. It is diagnostic; it does not repair data.
- **Event Analytics** coordinates derived analytics across EventRuntime and TeamRuntime.
- **Weekly Event Projection** publishes the current week's event list used by public reads and polling selection.
- **Dedicated administrative Workflows** own explicit operator-requested jobs by responsibility.
- **Season Status Resolver** maintains the canonical FIRST season pointer used by season-aware operations.

A parent Workflow may only dispatch child Workflows. A parent reporting completion is not proof that every child has completed. Inspect child executions and application-level results before declaring a season ready.

## 2. Workflow inventory

The Worker registers eleven Workflow classes. The administrator-facing season-ingest operation is an alias that starts SeasonDiscoveryWorkflow; it is not a separate Cloudflare Workflow.

| Cloudflare Workflow name | Binding | Class | Purpose |
|---|---|---|---|
| `season-discovery` | `SEASON_DISCOVERY` | `SeasonDiscoveryWorkflow` | Discover and publish event/team directories; register event runtimes |
| `event-season-readiness` | `EVENT_SEASON_READINESS` | `EventSeasonReadinessWorkflow` | Initialize event runtimes for a season |
| `team-season-readiness` | `TEAM_SEASON_READINESS` | `TeamSeasonReadinessWorkflow` | Initialize team runtimes for a season |
| `season-status-resolver` | `SEASON_STATUS_RESOLVER` | `SeasonStatusResolverWorkflow` | Resolve canonical FIRST season status |
| `coverage-audit` | `COVERAGE_AUDIT` | `CoverageAuditWorkflow` | Audit season-wide runtime and data coverage |
| `weekly-event-projection` | `WEEKLY_EVENT_PROJECTION` | `WeeklyEventProjectionWorkflow` | Refresh the current-week event projection |
| `polling-coordinator` | `POLLING_COORDINATOR` | `PollingCoordinatorWorkflow` | Select due work and dispatch runtime refreshes |
| `event-analytics` | `EVENT_ANALYTICS_WORKFLOW` | `EventAnalyticsWorkflow` | Calculate and publish event analytics |
| `team-seed` | `TEAM_SEED_WORKFLOW` | `TeamSeedWorkflow` | Initialize one team and register historical event identities |
| `event-team-seed` | `EVENT_TEAM_SEED_WORKFLOW` | `EventTeamSeedWorkflow` | Initialize an event and seed its participating teams |
| `team-season-analytics` | `TEAM_SEASON_ANALYTICS_WORKFLOW` | `TeamSeasonAnalyticsWorkflow` | Rebuild team-season analytics for an event roster |

Configured Workflow concurrency limits:

| Workflow | Limit |
|---|---:|
| Season Discovery | 1 |
| Event Season Readiness | 4 |
| Team Season Readiness | 4 |
| Season Status Resolver | 1 |
| Coverage Audit | 1 |
| Weekly Event Projection | 1 |
| Polling Coordinator | 1 |
| Event Analytics | 8 |
| Team Seed | 1 |
| Event Team Seed | 1 |
| Team Season Analytics | 1 |

These are Cloudflare Workflow concurrency settings, not promises about the number of provider requests made simultaneously inside every execution. Individual workflows also implement their own batching and concurrency.

## 3. Automatic schedules

The `runtime` Worker has these cron triggers in `wrangler.toml`:

| Cron expression | UTC schedule | Workflow purpose |
|---|---|---|
| `*/5 * * * *` | Every five minutes | Polling Coordinator |
| `2 4 * * *` | Daily at 04:02 | Polling Coordinator daily run |
| `0 16 * * *` | Daily at 16:00 | Weekly Event Projection |

All times are UTC.

The five-minute and daily triggers both invoke the Polling Coordinator; the daily invocation enables the daily team-polling path and starts the unified Season Discovery/ingestion Workflow if the current season is not already complete. The daily 16:00 trigger refreshes the weekly event projection.

Do not create separate cron triggers for individual EventRuntime or TeamRuntime objects. Polling is centrally coordinated; Durable Object alarm polling is not the operating model.

## 4. Workflow details and operator guidance

### 4.1 Season Status Resolver

**Purpose:** Resolve and persist the canonical FIRST season status.

The resolver fetches TBA `/status` and copies `current_season` and `max_season` into separate four-digit string KV keys. It also stores the complete raw response in `tba_status` and the refresh timestamp in `tba_status_checked_at`. Season Discovery reads `tba_status.max_team_page` from KV for the TBA team-directory pagination boundary. No TBA `/status` fields are persisted in D1.

FieldView-owned range metadata is stored separately: `min_season` is `1992`, and `min_available_season` is the lowest ingested season still retained.

**Run it when:**
- Setting up or recovering the system when the canonical record is absent.
- An administrative operation reports that the canonical season is unavailable.
- The canonical season status needs an explicit refresh.

**Verify:** The public `/season/current` endpoint returns a valid season record. A missing record is represented by HTTP 204; invalid persisted data produces an error.

**Do not confuse it with:** Discovering a season. Resolving the current season does not populate that season's event or team directories.

### 4.2 Season Discovery

**Purpose:** Discover and publish a season's event and team directories.

Discovery is phased and team-directory acquisition is resumable. The event phase obtains the requested year's event directory, publishes chunked data when needed, then sends bounded event batches to the dedicated Queue. The Queue consumer registers each EventRuntime and hydrates all twelve TBA event resources plus the event Statbotics matches resource. The Workflow waits for every event batch to finish before it begins team-directory discovery. The team phase obtains the paginated team directory, then sends bounded team batches to the same Queue consumer. Each TeamRuntime is registered and hydrated with all seven defined TBA, Statbotics, and FRC-Colors resources. Per-entity completion records make retries resumable. Monitor the `fieldview-season-ingest` backlog and `fieldview-season-ingest-dlq`, along with structured `[SEASON_INGEST_QUEUE]` batch/retry/dead-letter logs; a completed Workflow must have no outstanding batch waits.

The workflow uses the canonical season record for TBA pagination metadata. The requested discovery year remains an explicit input and does not have to equal the canonical current season.

**Run it when:**
- Bringing a new FIRST season into FieldView.
- A season's event or team directory is absent or incomplete.
- Recovering a discovery job with failed team pages.

**Verify:**
- The event discovery document exists for the requested year.
- The team manifest reports a complete directory.
- The published team registry count agrees with the manifest.
- The discovery job record is terminal and does not report failed pages or unresolved warnings.

**Important:** Season ingestion hydrates provider endpoint records only. It does not require or publish complete EventState or TeamState projections; those may not be derivable before matches have been played. Complete-state rehydration remains a separate explicit operation.

### 4.3 Event Season Readiness

**Purpose:** Register and initialize EventRuntime instances for the discovered events in a season.

The workflow reads the published event directory, checks runtime registration/readiness, and dispatches bounded baseline initialization work for events that need it. It remains a separate manual recovery operation and is not part of the unified season-ingestion path. It records outcomes for inspection.

**Run it when:**
- Initializing event runtimes after discovery.
- Recovering events that are missing runtime registration or baseline data.
- Explicitly re-running readiness after correcting an underlying issue.

**Verify:** Inspect the parent execution and its child/batch executions, then inspect the affected EventRuntime state. A successful parent dispatch alone is not proof that all event runtimes are ready.

### 4.4 Team Season Readiness

**Purpose:** Register and initialize TeamRuntime instances for the season's published team directory.

The workflow checks team runtime registration and readiness, initializes missing baseline resources, and records per-team outcomes. It remains a separate manual recovery operation and is not part of the unified season-ingestion path.

**Run it when:**
- Initializing team runtimes after the team directory is complete.
- Recovering teams missing runtime registration or baseline state.
- Re-running readiness after correcting a provider or runtime issue.

**Verify:** Inspect child/batch executions and the affected TeamRuntime states. Confirm that the directory is complete before treating the season-wide result as authoritative.

Event and team readiness are independent after discovery has published both directories. They may be run concurrently.

### 4.5 Coverage Audit

**Purpose:** Produce an application-level picture of season data completeness.

The audit evaluates discovered events and teams and records counts for runtime registration, event state, team snapshots, provider resource completeness, analytics publication/cohort status, and read errors.

The audit has terminal outcomes including completed, stale, failed, and cancelled. If the discovery inputs change while the audit is running, its result is marked stale so operators do not mistake a mixed-generation report for a current audit.

**Run it when:**
- After initial season readiness.
- After a large recovery or backfill.
- When investigating missing or partial data.
- Before declaring a season operationally ready.

**Do not use it as a repair command.** Coverage Audit inspects state; it does not fetch provider data or initialize runtimes.

**Verify:** Check the terminal status and counts. Investigate missing registrations, incomplete resources, failed snapshots, analytics failures, and read errors. Re-run the audit if its result is stale or after repairs are complete.

### 4.6 Weekly Event Projection

**Purpose:** Publish the current week's event list.

The workflow refreshes event discovery as needed, evaluates event dates, and publishes the projection at:

`projections/events-this-week/current.json`

The public `/events/this-week` endpoint reads this published projection. If no valid projection is available, the endpoint can return HTTP 204 rather than initiating discovery as a side effect.

**Run it when:**
- The current-week projection is missing.
- The projection is stale after event-directory changes.
- An operator needs an explicit refresh rather than waiting for the Monday schedule.

**Verify:** Read `/events/this-week` and check the projection's week start, evaluation/check timestamps, and event list. A successful Workflow execution should result in a valid published projection.

### 4.7 Polling Coordinator

**Purpose:** Decide which event/team runtime refreshes are due and dispatch those refreshes.

The coordinator reads the canonical season and the published weekly event projection, evaluates event lifecycle and refresh eligibility, checks runtime readiness, and dispatches due work. The daily invocation also enables the team polling path. The coordinator additionally participates in analytics recovery.

The coordinator is an orchestrator, not the provider client. EventRuntime and TeamRuntime own provider requests, conditional validators, state persistence, and publication.

**Automatic operation:** Every five minutes, plus the daily 04:02 UTC run.

**Run it manually only when:**
- Investigating or recovering a missed polling cycle.
- An explicit operational action requires a coordinator pass.
- Testing a change to polling selection or dispatch.

**Verify:** Inspect the Workflow result and its dispatch outcomes, then inspect the target runtime's state/revisions and provider retrieval timestamps. A dispatched refresh is not necessarily the same as a successfully completed refresh.

**If no work is eligible:** An early successful exit is expected. Do not interpret an idle run as a hung Workflow.

### 4.8 Event Analytics

**Purpose:** Coordinate calculation and publication of event analytics across EventRuntime and TeamRuntime.

The workflow:
1. Reads versioned event analytics input from EventRuntime.
2. Identifies participating teams and resolves registered TeamRuntime owners.
3. Reads versioned team-season analytics inputs.
4. Reads existing team-event analytics publications.
5. Determines whether all teams or only affected teams require recalculation.
6. Requests team-level calculations from TeamRuntime.
7. Publishes the aggregate to EventRuntime.
8. Acknowledges successful publications back to TeamRuntime.
9. Records execution status and revision information.

A null affected-team list means the workflow must consider the full event roster. An explicit list allows incremental recalculation, subject to revision and input-consistency checks.

The workflow has bounded retry handling for retryable failures and revision conflicts. It is normally dispatched by relevant runtime/webhook processing rather than started as routine manual maintenance.

**Run or retry it when:** An event's analytics publication is missing or failed and the source runtime inputs are available. Prefer the supported Team Season Analytics Workflow or normal event refresh/webhook path so the correct event key and affected-team semantics are preserved.

**Verify:** Inspect the analytics execution record, status, retry workflow ID/reason where present, source revisions, published team-result counts, and EventRuntime's resulting analytics publication.

### 4.9 Dedicated administrative Workflows

Administrative operations are split by responsibility. The Jobs module remains a thin control plane: it validates the request, selects the owning Workflow, and exposes status and lifecycle controls. It does not perform the operation itself.

| Workflow | Purpose |
|---|---|
| Team Seed | Initialize one team and register its historical event identities |
| Event Team Seed | Initialize one event, seed its participating teams, and register their historical event identities |
| Team Season Analytics | Rebuild the season analytics cache for the participating teams in a published event roster |

The administrator-facing Season Ingest control starts the same SeasonDiscoveryWorkflow used by daily automation. It performs event discovery and full available-resource hydration first, then team discovery and full available-resource hydration. The Workflow waits for Queue batch completion at each phase boundary. It does not dispatch the independent readiness workflows.

**Use the narrowest operation that matches the repair.** Do not start a season-wide readiness pass to repair one team or event, and do not use analytics rebuilds to reacquire provider data.

The admin interface exposes preview, start, pause, resume, and cancel controls where supported by the owning Workflow.

## 5. Recommended season bring-up procedure

Use this order for a new season or a full season reinitialization:

1. **Resolve TBA season status.** Run Season Status Resolver and verify `current_season`, `max_season`, `tba_status`, and `tba_status_checked_at` in KV.
2. **Start Season Ingest.** Use the administrator control or the supported discovery trigger for the target year. Both start the same `SeasonDiscoveryWorkflow` used by daily automation.
3. **Verify the event phase.** Confirm every discovered event runtime is registered and its available endpoint resources are hydrated before team discovery begins.
4. **Verify the team phase.** Confirm the team directory is complete and every discovered team runtime is registered and hydrated.
5. **Inspect failures and unavailable resources.** Unavailable provider resources (for example, match data that does not exist yet) are recorded but do not fail ingestion. Retry transient failures; do not treat unavailable resources as missing full-state publications.
6. **Audit coverage.** Run Coverage Audit after season ingestion has settled.
7. **Repair gaps.** Use the separate Event Season Readiness or Team Season Readiness operation for targeted baseline recovery. Use the separate complete-state rehydration operation when a full EventState or TeamState publication is required.
8. **Refresh the weekly projection.** Run Weekly Event Projection if it is missing or stale.
9. **Return to automatic operation.** Daily automation invokes the same SeasonDiscoveryWorkflow when the current season is not complete; Polling Coordinator maintains recurring refreshes.
10. **Check analytics.** Verify Event Analytics executions and publications for events with usable source data.

A season is not ready merely because discovery or a parent readiness dispatcher completed. Use published directories, child execution outcomes, runtime state, and a current coverage audit as evidence.

## 6. Troubleshooting quick reference

| Symptom | First investigation/action |
|---|---|
| TBA season metadata unavailable | Run Season Status Resolver; inspect `current_season`, `max_season`, and `tba_status` in KV |
| Event directory missing | Inspect or run Season Discovery for that year |
| Team directory incomplete | Inspect discovery job progress and failed team pages; resume/retry discovery |
| Event runtime not registered | Run Event Season Readiness and inspect the event's child result |
| Team runtime not registered | Run Team Season Readiness and inspect the team's child result |
| Runtime registered but initial data missing | Inspect that runtime's readiness and provider resource state |
| Coverage report is stale | Run a new audit after discovery has stopped changing |
| Coverage shows missing/partial resources | Repair the owning runtime using readiness or an appropriate dedicated administrative Workflow, then re-audit |
| Weekly event list missing or stale | Run Weekly Event Projection; verify `/events/this-week` |
| Polling run has no dispatches | Check weekly projection, event lifecycle eligibility, due intervals, and runtime readiness; an empty run can be normal |
| Analytics missing or failed | Inspect Event Analytics execution/retry details and source revisions; verify EventRuntime and TeamRuntime inputs |
| Admin operation appears stuck | Inspect the dedicated administrative Workflow execution and persisted job progress before starting another operation |

## 7. Production and Preview safety

The Wrangler configuration intentionally does not bind Preview deployments to the production Workflows. Cloudflare does not provision isolated per-Preview Workflow instances for this Worker configuration; binding Preview to the production Workflows would risk executing with production D1/KV/Durable Object resources.

Preview is therefore configured as read-only. Runtime routes reject Preview mutations and Workflow dispatch. Run operational procedures in this document against the production Worker unless a separately isolated Workflow executor is deliberately introduced.

Administrative routes are protected by Cloudflare Access and internal runtime authorization. Use the protected FieldView admin interface for application operations; do not expose runtime admin credentials in browser code, scripts, or public endpoints.

## 8. Which console should operators use?

Use **Cloudflare** for infrastructure-level operations:
- Worker deployments and rollbacks.
- Worker logs, errors, traces, and performance.
- Workflow execution diagnostics.
- Durable Object observability.
- D1/KV infrastructure inspection.

Use **FieldView Admin** for application-level operations:
- Season discovery and ingestion.
- Event/team readiness.
- Targeted runtime seeding.
- Coverage audits.
- Weekly projection refresh.
- Application-level workflow and data status.

The admin frontend is an operator client of the runtime's administrative API. The runtime and its scheduled jobs must remain operational if the admin frontend is unavailable.

## 9. Source files

When updating this runbook, consult these implementation files first:

- `workers/fieldview/wrangler.toml` — Workflow registrations, concurrency limits, cron schedules, and Preview bindings.
- `workers/fieldview/src/jobs/index.ts` — Season Discovery, Coverage Audit, and thin administrative Workflow dispatch.
- `workers/fieldview/src/jobs/season-readiness.ts` — Season Status Resolver and event/team readiness.
- `workers/fieldview/src/jobs/polling-coordinator.ts` — Polling selection and dispatch.
- `workers/fieldview/src/jobs/weekly-event-projection.ts` — Weekly projection generation.
- `workers/fieldview/src/jobs/event-analytics.ts` — Cross-runtime analytics orchestration.
- `workers/fieldview/src/jobs/admin-workflow-base.ts` — Shared administrative Workflow record lifecycle only.
- `workers/fieldview/src/jobs/team-seed.ts` — Team Seed Workflow.
- `workers/fieldview/src/jobs/event-team-seed.ts` — Event Team Seed Workflow and participant batching.
- `workers/fieldview/src/jobs/team-season-analytics.ts` — Team Season Analytics Workflow.
- `workers/fieldview/src/jobs/season-ingest-queue.ts` — bounded Queue producer/consumer, per-entity idempotency, and Workflow phase acknowledgements.
- `workers/fieldview/src/jobs/admin-workflows.ts` — Export surface for the dedicated administrative Workflows.
- `workers/fieldview/src/runtime/index.ts` — Runtime administrative routes and scheduled dispatch.

**Maintenance rule:** Update this document whenever Workflow registration, cron schedules, operation inputs, dispatch behavior, or administrative lifecycle semantics change.
