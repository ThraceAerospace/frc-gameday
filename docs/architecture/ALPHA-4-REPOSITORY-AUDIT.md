# Alpha 4 repository and architecture audit

**Branch:** alpha-4  
**Audit scope:** Issue #41  
**Inventory snapshot:** 342 tracked files, including 73 test files

## Repository inventory

The tracked tree was grouped by ownership to make orphaned files and misplaced responsibilities visible.

| Area | Files | Disposition |
| --- | ---: | --- |
| apps/web | 116 | Retained: Next.js presentation, server-side runtime access, and UI tests |
| workers/fieldview | 87 | Retained: Cloudflare runtime, jobs/workflows, and runtime/job contract tests |
| packages/domain | 33 | Retained: provider-independent normalized contracts and domain tests |
| packages/analytics | 29 | Retained: pure calculations, versioned definitions, audit metadata, and math tests |
| docs/architecture | 29 | Retained: current architecture decisions, operational contracts, and migration plans |
| packages/providers | 20 | Retained: generated schemas, provider clients, compatibility types, and provider tests |
| apps/admin-cloudflare | 5 | Retained: administrator assets built into the Worker deployment |
| Remaining root/docs/workflow files | 23 | Retained: repository config, runbooks, indexes, and workflow definitions |

There are three provider generated declaration files: TBA, Statbotics, and FRC Colors. They are regeneration outputs and must not be hand-edited. The Statbotics compatibility response declarations live in compatibility.ts, outside generated.ts.

The empty .vscode/settings.json was removed. CLAUDE.md was retained because it delegates to AGENTS.md rather than duplicating instructions. No generated source, lockfile, workflow, or app subtree was removed merely to reduce the file count.

This inventory is a complete path-level inventory of the tracked tree. It is not a claim that every line of all 341 files received an independent human semantic review; the content review below focuses on architecture boundaries, active code paths, calculation correctness, test ownership, and stale documentation. The remaining broad UI lint debt is recorded rather than hidden.

## Provider ownership review

- TBA, Statbotics, and FRC Colors each have an owning provider client.
- The web application does not import low-level provider clients or generated provider declarations.
- Provider transport host literals are confined to provider packages; the new provider-boundaries test enforces that boundary across the web app, Worker, domain, and analytics source trees.
- TBA derives runtime route templates from generated OpenAPI operation metadata. Statbotics and FRC Colors keep route templates inside their clients while upstream operation metadata remains incomplete. No parallel endpoints.ts registries are introduced.
- Generated declarations are re-exported through provider package types.ts modules. TBA event predictions and selected Statbotics response shapes remain explicit handwritten compatibility exceptions.
- Endpoint-path persistence keys remain a temporary EventRuntime/TeamRuntime storage encoding. They are not declared as the final canonical resource identity. The Alpha 5 SQLite design proposes typed provider/resource/scope identity columns.

The direct provider-host scan found no upstream provider host literals in app, Worker, domain, or analytics source. The regression test now guards that result.

## Analytics audit

The analytics package was checked against its versioned definition catalog and current implementation. The manual math audit records:

- the population and nullability rules for score residuals, EPA totals/contribution, prediction calibration, qualification anomalies, penalty outliers, playoff aggregates, and team-season comparisons;
- hand-calculated expected values for population standard deviation, contribution percentages, percentiles, Brier score, upper-median MAD, penalty quartiles, and playoff sample standard deviation;
- boundary tests for inclusive prediction probability labels and invalid probabilities;
- the roster correctness fixes made during the audit.

Corrections in this branch reject incomplete, duplicate, negative, or non-finite alliance EPA inputs; count each team once per match; reject duplicate alliance rosters for repeated-combination and playoff grouping; and reject invalid win probabilities consistently.

See [Manual analytics math audit](../analytics/MANUAL-MATH-AUDIT.md) and [Calculation auditability](../analytics/CALCULATION-AUDITABILITY.md).

## Persistence investigation

The current EventRuntime, TeamRuntime, Multiplexer, and RemoteSessionRuntime classes use SQLite-backed Durable Object storage through the relational adapter in `workers/fieldview/src/runtime/sqlite-runtime-store.ts`. The adapter maps legacy storage keys into runtime metadata, provider resources, immutable provider representations, and analytics records. EventState and TeamState remain read-time projections; TeamEventState remains a purpose-specific persisted analytics output.

The migration is an explicit authenticated operation (`/internal/admin/storage/migrate`) on each Durable Object instance. Schema initialization is automatic, but legacy records are not imported automatically during activation. The migration must be run and verified per existing object before legacy KV records can be considered retired. The current migration should be treated as incomplete until production object inventory, imported counts, idempotent reruns, and post-migration reads are verified.

D1 remains responsible for discovery catalogs and cross-object operational coordination. KV remains responsible for read-heavy TBA season metadata and lightweight projections; `current_season`, `max_season`, and the raw `tba_status` snapshot are not persisted in D1. The SQL migration is therefore an ownership migration inside existing DOs, not a wholesale replacement of D1 or KV.

See [Durable Object SQLite persistence investigation](SQLITE-PERSISTENCE-DESIGN.md).

## Retired test branch review

The old testing/unit-test-suite branch was based on a removed source layout and Redis-backed architecture. Its eight test files were reviewed individually:

| Legacy test | Disposition |
| --- | --- |
| architecture/component-types.test.mjs | Old component-local type baseline and src/ insights module contract no longer match package/domain ownership. Current typecheck and provider-boundary checks cover the active ownership boundary. |
| architecture/data-boundaries.test.mjs | Its useful provider-client/generated-schema boundary was ported and adapted as workers/fieldview/test/runtime/provider-boundaries.test.mjs. |
| integration/event-analytics-pipeline.test.mjs | Exercised the retired EventAnalytics Redis/progressive pipeline. Current Workflow dispatch, recovery, EventRuntime, and analytics orchestration contract tests cover the replacement architecture. |
| integration/event-analytics-route.test.mjs | Exercised the removed legacy Next.js analytics route. Current server snapshot/runtime route tests and Worker workflow contracts cover the active request path. |
| unit/insights-calculations.test.mjs | Its independently useful mean, residual, EPA total, duplicate-roster, and contribution cases were moved into current analytics tests; broader formula checks are in manual-math-audit.test.mjs. |
| unit/statbotics-client.test.mjs | Tested Redis caching, locks, and cache pagination in the old client. The current provider client is stateless; ETag, 304, stale-response, and concurrency ownership are tested at the current provider/runtime boundary. |
| unit/tba-client.test.mjs | Tested Redis cache/tag invalidation and old client reconciliation. Current TBA client tests and EventRuntime endpoint-state/webhook tests cover the active ownership model. |
| unit/tba-match-utils.test.mjs | Sorting and next/last selection are covered by the current matchUtils tests and domain match-ordering tests. The old helper-only API was not reintroduced. |

The branch itself remains present because the available GitHub connection exposes file/branch creation and updates but no delete-ref operation. No branch was force-moved or overwritten as a substitute for deletion. Delete testing/unit-test-suite after confirming the review of its recovered assertions.

## Dependency and lint audit

A root depcheck pass flagged openapi-typescript as unused because the package is invoked as a CLI by the provider generation scripts. It is required and was retained. The same scan reported workspace React imports as missing at the root level; those are workspace-scoped dependencies, so the root-only report is not a reliable removal signal. Knip could not complete in the 4 GB sandbox because its parser exhausted the available ArrayBuffer allocation. No dependency was removed on the basis of these false-positive/incomplete scans.

Lint cleanup fixed the 36 JSX apostrophe errors, four prefer-const errors, one explicit any, and one synchronous-script warning observed in the baseline. The remaining non-blocking lint baseline is 33 errors and 81 warnings, primarily React effect/state/ref rules in existing UI components. Those were not suppressed or mechanically rewritten because doing so without component-level behavior review would be unsafe.

## Verification

The branch was installed and tested in a clean Vercel sandbox after the code changes:

- npm test — passed.
- npm run typecheck — passed.
- npm run build — passed.
- npm run lint — still reports the documented non-blocking baseline.

The complete repository test command regenerates TBA, Statbotics, and FRC Colors declarations before running the test suites. The generated output remained clean after regeneration.
