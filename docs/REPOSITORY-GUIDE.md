# FieldView Repository Guide

> **Repository:** `ThraceAerospace/frc-gameday`  
> **Branch reviewed:** `alpha-4`  
> **Inventory snapshot:** 361 tracked files  
> **Purpose:** A working architectural and codebase orientation for developers. This document records the repository-level explanation prepared during the Alpha 4 review; it is not a line-by-line audit of all 361 files.

## 1. What the repository is

FieldView is a FIRST Robotics Competition (FRC) event and team data application. It combines upstream competition data, provider-specific normalization, domain-level records, analytics, persistent runtime state, background orchestration, and a web interface. The repository is organized as a monorepo so that the frontend, backend runtime, reusable packages, operational tooling, and documentation can evolve together while keeping their responsibilities separate.

At a high level:

- **The web application** presents event, team, match, qualification, playoff, alliance, and review information.
- **The Cloudflare runtime** owns backend coordination, durable event/team state, realtime sessions, and request dispatch.
- **Provider packages** encapsulate communication with external data providers such as The Blue Alliance (TBA) and Statbotics.
- **Domain and analytics packages** define FieldView's internal data contracts and calculations independently of provider transport.
- **Jobs and workflows** perform discovery, readiness checks, ingestion, polling, recovery, analytics, projections, and migrations.
- **The admin application** provides operational visibility and controls for the Cloudflare runtime.
- **Documentation and tests** describe and protect the system's contracts, decisions, and behavior.

## 2. Architectural model

The intended flow is:

```text
External providers (TBA, Statbotics, ...)
              |
       Provider clients
              |
   Provider data / generated types
              |
   Domain normalization and contracts
              |
  Cloudflare runtime and durable records
       |              |              |
   EventRuntime   TeamRuntime    Multiplexer
       |              |              |
       +------ Workflows / Queues ----+
                      |
               Web application
                      |
             Browser realtime client
```

This is a conceptual flow, not a claim that every operation traverses every layer. Some workflows and endpoints have narrower paths.

### Responsibility boundaries

**Providers** own upstream API details: request construction, authentication where applicable, response parsing, provider schemas, and provider-specific caching/ETag behavior. Callers should use provider clients/services rather than constructing ad-hoc upstream `fetch()` URLs.

**Domain** owns FieldView's canonical concepts and contracts. It should not become a dumping ground for provider transport details or runtime-specific implementation.

**Analytics** owns calculations and result contracts. Analytics should consume normalized domain data rather than reaching directly into provider APIs.

**Runtime** owns orchestration at request time, durable state, reconciliation, conditional responses, and coordination among runtime objects. Durable Objects are scoped around the entity/state they coordinate rather than treated as one giant global database.

**Jobs/workflows** own background execution and multi-step orchestration. Individual workflows should have a focused responsibility; avoid turning administrative or orchestration workflows into generic “do everything” entry points.

**Web** owns presentation and user interaction. It consumes FieldView-facing contracts rather than reimplementing backend provider logic.

### Cloudflare storage and execution roles

The Alpha 4 architecture uses several Cloudflare primitives for distinct purposes:

- **Durable Objects with SQLite storage** hold strongly scoped, coordinated state for entities such as events and teams. An individual Durable Object is the natural owner of its own transactional state and coordination.
- **D1** is used for shared relational/system records where a globally queryable database is appropriate; it is not a replacement for every entity's Durable Object state.
- **KV** holds small, broadly readable metadata such as season bounds/status markers.
- **Queues** decouple ingestion and refresh work from request handling and allow work to be processed asynchronously.
- **Workflows** coordinate durable multi-step background operations and recovery.
- **The Multiplexer Durable Object** coordinates shared realtime publication/session behavior rather than serving as the persistent owner of all event/team data.

The project intentionally avoids R2 and does not assume that Cloudflare resources may require a payment method on file. Do not introduce infrastructure that violates those constraints without an explicit architectural decision.

## 3. Runtime and data lifecycle

A typical data lifecycle is:

1. **Discover a season and its events/teams.** Discovery and readiness jobs establish which records exist and what information is available.
2. **Register runtime identities.** Event and team runtime objects are identified and bootstrapped.
3. **Queue ingestion.** Season ingestion publishes work to queues instead of performing an unbounded synchronous import in a request.
4. **Acquire provider data.** Provider clients retrieve upstream data and preserve provider-specific response semantics.
5. **Normalize and persist.** Runtime/domain layers convert acquired records into FieldView-owned state and persist revisions in the appropriate Durable Object or shared system store.
6. **Refresh and reconcile.** Polling and reconciliation logic determine what needs refreshing, handle provider changes, and avoid unnecessary work.
7. **Calculate analytics and projections.** Event/team analytics and scheduled projections derive higher-level information from normalized records.
8. **Serve snapshots and updates.** The web application obtains initial state and then receives realtime changes through the shared browser/runtime channel.

### Event and team ownership

- **EventRuntime** is the event-scoped owner of event data and revisions. Its scope includes event-level source/observed data such as matches, rankings, alliances, and event analytics inputs/results.
- **TeamRuntime** is the team-scoped owner of team progression and team/event-related state, including the team's event and match relationships.
- Event and team records are related, but neither should casually become a duplicate authoritative store for the other's entire data set. Cross-entity effects should be explicit and coordinated.
- SQL-backed revision rows and FieldView ETags support conditional reads and change detection. Provider ETags/304 responses are a separate upstream optimization and should not be confused with FieldView's own revision identity.

### Realtime model

The browser-side shared worker coordinates a single shared realtime socket for browser contexts. The application should be snapshot-first: obtain a usable initial state, then apply data-bearing publications as updates arrive. Realtime messages should carry the data needed by consumers rather than merely announcing that they should independently refetch everything.

The Multiplexer is a coordination/publication component; it is not intended to replace EventRuntime or TeamRuntime as the owners of their respective durable records.

## 4. Repository inventory

The repository contains **361 tracked files** in the reviewed Alpha 4 snapshot. The following is the functional inventory from the review. File names are listed where they were identified; a directory's exact contents can change as the branch evolves.

### Root and repository configuration

The root contains the monorepo's package scripts, dependency/workspace configuration, TypeScript/build/lint/test configuration, repository metadata, and contributor-facing setup files. These files establish how all packages are installed, type-checked, tested, generated, and built.

Treat root configuration as shared infrastructure: a change to module format, TypeScript settings, package-manager behavior, or build scripts can affect several workspaces. Cross-platform scripts should use Node APIs and portable path handling rather than shell-specific assumptions.

### `apps/web/` — Next.js application

This is the user-facing web application.

- **App Router routes and layouts** define the pages, nested layouts, loading/error boundaries, and route-level composition.
- **Event views** present event overview and event-specific information.
- **Team views** present team investigation and progression.
- **Match/qualification/playoff views** present match schedules, results, qualification information, playoff brackets, and alliance information.
- **Suggested Review** surfaces information that merits further inspection.
- **Components** contain reusable visual and interaction units, including match-oriented cards and shared display elements.
- **Library/client modules** contain browser-facing data access, state, realtime/shared-worker integration, formatting, and presentation helpers.
- **Styles and assets** implement the visual system.

UI conventions noted during the review include using predicted borders/flags on MatchCards, striking through disqualified entries, and avoiding a red/blue palette as the application's primary visual language. These are presentation conventions, not backend data semantics.

### `packages/domain/` — canonical FieldView contracts

The domain package defines the internal language used across the application and runtime.

Its responsibilities include:

- Canonical types for teams, events, matches, rankings, alliances, and related records.
- Normalized representations that shield consumers from provider-specific payload shapes.
- Shared identifiers and contracts for runtime/application boundaries.
- Domain result contracts used by analytics and other packages.

The domain package should remain provider-agnostic wherever practical. Provider response types belong in provider packages or generated provider output; FieldView's normalized types belong here.

### `packages/analytics/` — calculations and analytical contracts

The analytics package contains reusable calculations and their input/output contracts. It is intended to operate on normalized FieldView data, not to own network access or persistence.

The documentation inventory includes calculation auditability, domain result contracts, and manual math audit material. These documents are important when changing formulas: calculation behavior should be explainable and independently checkable, not merely “whatever the current implementation returns.”

The system currently integrates TBA and Statbotics information. Statbotics match-level data is associated with match keys; its pre-match and post-match EPA concepts must remain distinguishable. TBA's event-level prediction information has a different shape and should not be forced into a misleadingly identical provider contract.

### `packages/providers/` — external provider integrations

Provider packages isolate upstream services and their schemas/transport details.

- **TBA integration** handles The Blue Alliance API and its response contracts.
- **Statbotics integration** handles Statbotics API data and its response contracts.
- **Generated provider types** are produced from upstream OpenAPI/schema sources where available.
- **Provider clients/services** centralize URL construction, headers, serialization, caching, response handling, and provider-specific behavior.

The project's default is generated OpenAPI types/specifications as the source of truth. Avoid maintaining a parallel handwritten endpoint catalog such as a manually curated `endpoints.ts` when it can be generated. If upstream schemas are insufficient and a handwritten override is necessary, document the gap and keep the override narrow. Do not leak FieldView domain types into generated provider files.

Provider calls should pass through the provider client/service. Runtime or requestor code should not assemble arbitrary provider URLs and call `fetch()` directly.

### `workers/fieldview/` — Cloudflare Worker

This is the backend Worker deployment and its runtime implementation. The deployment configuration is under `workers/fieldview/wrangler.toml`; the Worker is deployed as the environment-neutral `runtime` service, without Wrangler environments, and preview URLs are enabled.

The runtime source inventory identified these important modules:

| File | Responsibility |
|---|---|
| `src/runtime/index.ts` | Runtime entry/export surface. |
| `src/runtime/cloudflare.ts` | Cloudflare binding/platform integration. |
| `src/runtime/durable-object-base.ts` | Shared Durable Object base behavior. |
| `src/runtime/bootstrap.ts` | Runtime initialization/bootstrap coordination. |
| `src/runtime/runtime-dispatch.ts` | Dispatches runtime requests to the appropriate handling path. |
| `src/runtime/runtime-refresh.ts` | Refresh orchestration at runtime boundaries. |
| `src/runtime/event-runtime.ts` | Event-scoped Durable Object implementation. |
| `src/runtime/event-runtime-schema.ts` | Event runtime SQL schema/migrations. |
| `src/runtime/affected-match-teams.ts` | Determines team records affected by match/event changes. |
| `src/runtime/team-runtime.ts` | Team-scoped Durable Object implementation. |
| `src/runtime/team-runtime-schema.ts` | Team runtime SQL schema/migrations. |
| `src/runtime/sqlite-runtime-store.ts` | SQLite-backed runtime persistence. |
| `src/runtime/d1-record-store.ts` | D1-backed shared/system record persistence. |
| `src/runtime/endpoint-state.ts` | Endpoint/source state tracking. |
| `src/runtime/source-record.ts` | Source-record representation and handling. |
| `src/runtime/reconciliation.ts` | Reconciles acquired/source data with FieldView state. |
| `src/runtime/discovery-service.ts` | Runtime-facing discovery operations. |
| `src/runtime/analytics-orchestration-contract.ts` | Contracts between runtime and analytics orchestration. |
| `src/runtime/webhook-auth.ts` | Webhook authentication/verification. |
| `src/runtime/access-auth.ts` | Runtime access authentication/authorization. |
| `src/runtime/multiplexer.ts` | Shared realtime/session publication coordination. |
| `src/runtime/remote-session.ts` | Remote session lifecycle behavior. |

The Worker also contains deployment configuration, bindings, workflow/queue exports, and supporting modules. Keep the Worker entrypoint and binding declarations aligned with `wrangler.toml`; a declared class or workflow is not deployed merely because its source file exists.

### `workers/fieldview/src/jobs/` — background jobs and workflows

The jobs/workflows layer contains focused units for background orchestration. The review identified these modules:

| File | Responsibility |
|---|---|
| `index.ts` | Workflow/job exports and registration surface. |
| `types.d.ts` | Cloudflare/job type declarations. |
| `admin-workflow-base.ts` | Shared base behavior for administrative workflows. |
| `admin-workflows.ts` | Administrative workflow orchestration. |
| `discovery-client.ts` | Discovery access for jobs. |
| `calendar.ts` | Calendar/season timing support. |
| `season-readiness.ts` | Determines season-level readiness. |
| `team-seed.ts` | Seeds team runtime identities/data. |
| `event-team-seed.ts` | Seeds event/team relationships. |
| `season-ingest-queue.ts` | Enqueues season ingestion work. |
| `runtime-bootstrap-acquisition.ts` | Acquires data needed during runtime bootstrap. |
| `polling-coordinator.ts` | Coordinates scheduled polling/refresh activity. |
| `polling-policy.ts` | Determines what should be polled and when. |
| `retry-policy.ts` | Retry/backoff decisions. |
| `analytics-executions.ts` | Analytics execution coordination. |
| `event-analytics.ts` | Event analytics workflow. |
| `event-analytics-recovery-registry.ts` | Tracks/reconstructs event analytics recovery work. |
| `team-season-analytics.ts` | Team-season analytics workflow. |
| `sql-storage-migration.ts` | SQL storage migration orchestration. |
| `sql-storage-migration-queue.ts` | Queue-based migration work. |
| `weekly-event-projection.ts` | Weekly event projection workflow. |
| `weekly-projection.ts` | Weekly projection support/logic. |

The architectural preference is one responsibility per workflow. The runtime should not rely on Durable Object alarm polling as a substitute for a deliberate coordinator/workflow design. Season ingest should enqueue work; it should not become one huge synchronous request. Long-running full-season ingestion is acceptable when it is durable, observable, retry-safe, and bounded by platform quotas.

### `apps/admin-cloudflare/` — operational/admin application

This application provides an administrative view into the Cloudflare runtime and its operational state. It is separate from the end-user web application because operational controls, authentication, and runtime diagnostics have different audiences and risk profiles.

Admin capabilities should remain intentionally scoped. Avoid turning an administrative workflow or dashboard endpoint into a generic Swiss-army interface that can perform unrelated operations.

### `docs/` — architecture, operations, and decisions

The documentation inventory contained **49 files**. The most important groups include:

- **Entry/overview:** `README.md`, `ARCHITECTURE.md`.
- **Visual system:** `COLOR-SYSTEM.md`.
- **Data and analytics:** `EVENT-STATE-AND-ANALYTICS.md`, domain data model documentation, analytics calculation auditability and result-contract documents, and manual math audit material.
- **Operations:** `FIELDVIEW-WORKFLOW-RUNBOOK.md`, `FIELDVIEW-RUNTIME.md`, Cloudflare environment guidance, and operational dashboard/authentication documents.
- **Provider contracts:** `TBA-TYPES.md`, `STATBOTICS-TYPES.md`, `TBA-API-SCHEMA-GAPS.md`, provider type-generation guidance, and provider URL configuration.
- **Architecture and migrations:** Alpha 4/Alpha 5 scope and audit documents, storage identity audit, SQLite persistence design, migration plan, Cloudflare workload allocation, discovery/system-record inventory, season ingest, remote-session lifecycle, and the district overview projection proposal.
- **Architecture decisions:** the decisions directory contains foundational numbered documents, a dated decision record, and ADRs through ADR-0021. These record why the architecture is shaped as it is; consult them before changing an established boundary.

Documentation is part of the engineering system. When implementation changes invalidate a contract, update the relevant runbook, architecture note, schema documentation, or ADR rather than leaving contradictory guidance behind.

### Tests

The reviewed snapshot contained **84 test files**, including **49 Worker-related test files**. Tests are distributed across packages and applications and should be read alongside the implementation they protect.

A useful way to approach a subsystem is to inspect its implementation, its direct tests, and the relevant architecture/decision document together. Tests reveal edge cases and intended behavior that filenames and high-level docs cannot establish by themselves.

### GitHub Actions and automation

Workflow files under `.github/workflows/` automate repository validation and related CI tasks. They are part of the build/deployment contract: changes to scripts, generated files, package boundaries, or runtime configuration may require corresponding workflow changes.

## 5. Important design constraints and conventions

The following constraints were emphasized during the Alpha 4 architecture work:

1. **Generated provider contracts are the default.** Use upstream OpenAPI/schema generation as the source of truth. Handwritten exceptions must be justified and documented.
2. **Keep provider and FieldView types separate.** Generated provider files should not contain FieldView-specific domain types.
3. **Centralize provider transport.** Provider clients/services own upstream calls; consumers should not build provider URLs themselves.
4. **Keep runtime responsibilities explicit.** EventRuntime and TeamRuntime own their respective scoped state; D1 and KV have narrower shared/system roles.
5. **Use workflows and queues for background work.** Avoid giant synchronous ingestion and alarm-driven polling.
6. **Make retries safe.** Queue and workflow operations must tolerate retries without duplicating registrations or creating retry storms.
7. **Treat quotas as operational constraints.** Track work, avoid unnecessary writes, and make migration resumption idempotent.
8. **Keep workflows focused.** Avoid generic administrative “Swiss army knife” workflows.
9. **Preserve provider and FieldView conditional semantics.** Upstream ETags/304s and FieldView ETags/revisions serve related but distinct purposes.
10. **Keep scripts cross-platform.** Developer tooling should work in both Windows and Linux environments; avoid Unix-only or PowerShell-only assumptions.
11. **Do not add R2 or payment-method-dependent infrastructure.** This is an explicit project constraint.
12. **Keep Alpha 4 and Alpha 5 scopes distinct.** Alpha 4 is the current stabilization/storage migration line; Alpha 5 is intended for follow-on optimization/schema work rather than silently expanding Alpha 4.

## 6. Suggested reading order for a new contributor

1. `README.md` and `docs/README.md` — repository setup and documentation map.
2. `docs/ARCHITECTURE.md` — system boundaries and high-level design.
3. Relevant ADRs in `docs/decisions/` — rationale behind the boundaries.
4. `packages/domain/` — canonical internal data model.
5. `packages/providers/` — how upstream data is acquired and typed.
6. `packages/analytics/` — how normalized data becomes analytical results.
7. `workers/fieldview/src/runtime/` — request-time and durable state behavior.
8. `workers/fieldview/src/jobs/` — background ingestion, polling, analytics, and migration workflows.
9. `apps/web/` — how the data is presented to users.
10. `apps/admin-cloudflare/` — how operators inspect and manage runtime operations.
11. Tests for the specific subsystem being changed.

## 7. Review scope and limitations

This guide captures the repository overview and functional inventory prepared from the Alpha 4 tree and selected source/documentation inspection. It is deliberately an orientation document, not a claim that every tracked file has been read line by line or that every import/call relationship has been exhaustively traced.

In particular:

- The **361-file** figure is the tracked-file count for the reviewed tree snapshot; it will change as the branch changes.
- The **49 documentation files** and **84 test files** are inventory counts from that snapshot.
- File responsibilities in the inventory are concise architectural descriptions. For implementation-level changes, inspect the current source and tests rather than treating this guide as a substitute for them.
- Generated files should generally be understood through their generator and source schema, not edited directly.
- The repository is actively evolving; if a filename or subsystem has moved, the current Alpha 4 tree is authoritative.

The next level of review, beyond this guide, would be a true per-file source review with import/call-graph tracing and explicit coverage of every tracked file.
