# Alpha 4 repository and architecture audit

**Branch:** alpha-4  
**Audit scope:** Issue #41  
**Inventory snapshot:** 353 tracked files, including 79 test files (recounted 2026-12-15)

## Repository inventory

The tracked tree was grouped by ownership to make orphaned files and misplaced responsibilities visible.

| Area | Files | Disposition |
| --- | ---: | --- |
| apps/web | 116 | Retained: Next.js presentation, server-side runtime access, and UI tests |
| workers/fieldview | 95 | Retained: Cloudflare runtime, jobs/workflows, and runtime/job contract tests |
| packages/domain | 33 | Retained: provider-independent normalized contracts and domain tests |
| packages/analytics | 29 | Retained: pure calculations, versioned definitions, audit metadata, and math tests |
| docs/architecture | 31 | Retained: current architecture decisions, operational contracts, and migration plans |
| packages/providers | 20 | Retained: generated schemas, provider clients, compatibility types, and provider tests |
| apps/admin-cloudflare | 5 | Retained: administrator assets built into the Worker deployment |
| Remaining root/docs/workflow files | 24 | Retained: repository config, runbooks, indexes, and workflow definitions |

There are three provider generated declaration files: TBA, Statbotics, and FRC Colors. They are regeneration outputs and must not be hand-edited. The Statbotics compatibility response declarations live in compatibility.ts, outside generated.ts.

The empty .vscode/settings.json was removed. CLAUDE.md was retained because it delegates to AGENTS.md rather than duplicating instructions. No generated source, lockfile, workflow, or app subtree was removed merely to reduce the file count.

This is a complete path-level inventory of the 353-file tracked tree, including 79 test files. The comprehensive human file-by-file semantic review has not begun; this inventory and the targeted architecture, provider, analytics, test-branch, and persistence audits are not a substitute for that review. The remaining broad UI lint debt is recorded rather than hidden.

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

## Persistence investigation and production reconciliation

All four runtime classes are configured as SQLite-backed Durable Objects and construct the SQL storage adapter in `workers/fieldview/src/runtime/sqlite-runtime-store.ts`. EventRuntime and TeamRuntime own the canonical provider records in their respective scopes. EventState and TeamState remain read-time projections; TeamEventState remains a purpose-specific persisted analytics output.

The production migration run `sql-storage-migration-resume-20261205-1` is recorded as completed at 2026-12-07 03:10:01 UTC. Its final D1 run record reports:

- 4,419 registered EventRuntime/TeamRuntime targets completed out of 4,419.
- 588 EventRuntime receipts and 3,831 TeamRuntime receipts, matching the D1 registry counts and the live Durable Object namespace object counts.
- 177 completed batch records and no failed targets.
- 68,027 imported records: 25,335 runtime metadata, 30,954 provider resources, 2,575 immutable provider representations, and 9,163 analytics records.
- The migration Queue and its DLQ returned no visible messages during the 2026-12-15 audit.

Representative read-only SQL checks were performed against EventRuntime `2026mawne` and TeamRuntime `frc3461`. Their migration markers report 30 and 24 imported records respectively, matching their aggregate application-table row counts. Both returned no rows from `PRAGMA foreign_key_check`; all inspection queries reported zero row writes. A production write test was not performed. Cloudflare rejected direct `_cf_KV` access and `PRAGMA integrity_check` with `SQLITE_AUTH`, so those checks are not claimed.

The first-pass migration intentionally stores generic provider resources, immutable representations, runtime metadata, and analytics records. Empty typed event/team domain tables in the inspected objects are not evidence of a failed import; typed per-entity normalization is Alpha 5 work.

The migration Workflow enumerates only the registered EventRuntime and TeamRuntime populations. It does not sweep the singleton Multiplexer or ephemeral RemoteSessionRuntime identities. Their per-object migration route exists, but the shared Multiplexer and active remote-session legacy state have not been migrated or proven empty. The account currently lists one Multiplexer and ten RemoteSessionRuntime objects; two remote-session objects report stored data, which is not sufficient to establish whether legacy KV records remain. Direct legacy KV inspection is blocked by Cloudflare's SQL authorization boundary. The overall four-class persistence gate therefore remains open pending explicit migration or no-legacy-record verification for these objects.

A separate metadata anomaly was found in TeamRuntime `frc3461`: some provider-resource rows use the team number `3461` as `season_year` for Statbotics team-year and FRC Colors team-color resources. The JSON payloads retain their correct provider/season values, but the indexed metadata is wrong and must not be trusted for season filtering until the resource-identity mapping and existing rows are repaired. This is a schema/identity follow-up, not a missing-record import.

The SQL adapter's delete path also contained a condition that always deleted the legacy KV key even after the migration marker existed. That redundant compatibility-store write has been corrected and covered by a regression test in this Alpha 4 change.

D1 remains responsible for discovery catalogs and cross-object operational coordination. KV remains responsible for read-heavy TBA season metadata and lightweight disposable projections; `current_season`, `max_season`, and the raw `tba_status` snapshot are not persisted in D1. The SQL migration is an ownership migration inside existing DOs, not a wholesale replacement of D1 or KV.

See [Durable Object SQLite persistence](SQLITE-PERSISTENCE-DESIGN.md) for the detailed reconciliation and remaining verification gates.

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

Lint cleanup fixed the 36 JSX apostrophe errors, four prefer-const errors, one explicit any, and one synchronous-script warning observed in the baseline. The latest Alpha 4 CI run (2026-12-15, run 49589783181 on commit `98cdff74be0845b94cb61aa36485cc52428f6cf7`) reported 33 errors and 82 warnings. The job is configured as non-blocking; most remaining errors concern React effect/state/ref rules in existing UI components and require component-level review. Workspace/runtime tests, Workflow contract tests, TypeScript validation, and Worker bundle validation passed. The new SQL delete regression tests passed. The separate Production Smoke Tests run 49589783229 also passed. Those were not suppressed or mechanically rewritten because doing so without component-level behavior review would be unsafe.

## Verification

The branch was installed and tested in a clean Vercel sandbox after the code changes:

- npm test — passed.
- npm run typecheck — passed.
- npm run build — passed.
- npm run lint — still reports the documented non-blocking baseline.

The complete repository test command regenerates TBA, Statbotics, and FRC Colors declarations before running the test suites. The generated output remained clean after regeneration.
