# Alpha 4 and Alpha 5 scope

**Current release:** Alpha 4  
**Scope owner:** FieldView runtime and data architecture  
**Purpose:** make the SQL storage cutover an explicit Alpha 4 deliverable while preserving the larger schema and efficiency work for Alpha 5.

## Release boundary

Alpha 4 is no longer limited to the repository/provider cleanup and the initial SQL adapter implementation. It now includes moving the existing Durable Object application records onto the SQL-backed storage implementation and verifying the production cutover.

Alpha 5 remains the follow-on data-platform optimization release. It builds on the SQL system established in Alpha 4 rather than treating the initial schema as the final data model. Previously defined Alpha 5 work remains in Alpha 5; this scope update clarifies the boundary and adds no reason to pull that work forward into Alpha 4.

## Alpha 4 — SQL-backed Durable Object migration

### Included

1. **SQL-backed runtime storage**
   - Use SQLite-backed persistence for durable application state owned by EventRuntime and TeamRuntime. Multiplexer and RemoteSessionRuntime hold ephemeral coordination/session state and are excluded from durable migration acceptance.
   - Route application persistence through the SQL storage layer rather than the compatibility key/value API.
   - Keep the existing Durable Object classes, names, identities, and ownership boundaries stable.
   - Keep EventState and TeamState as read-time projections, not persisted canonical snapshots.
   - Preserve immutable provider representations separately from the latest reconciled provider-resource state.
   - Preserve purpose-specific persisted analytics outputs and their provenance.

2. **First-pass relational schema**
   - Establish the current schema for runtime metadata/revisions, provider resource heads, immutable provider representations, and analytics records.
   - Keep this first migration compatible with the existing runtime contracts.
   - Do not make speculative typed-entity table redesign a prerequisite for completing Alpha 4.

3. **Production migration**
   - Enumerate the registered EventRuntime and TeamRuntime identities.
   - Migrate each object through the authenticated per-runtime migration route.
   - Use bounded Queue batches coordinated by a durable Workflow.
   - Persist per-runtime receipts and batch completion records.
   - Resume safely after quota exhaustion or transient failure by reusing verified receipts from the previous run.
   - Keep the migration idempotent; do not repeat successful imports merely because an orchestration run must be resumed.

4. **Cutover verification**
   - Verify the registered runtime inventory did not change during the sweep.
   - Verify one valid migration receipt per registered EventRuntime and TeamRuntime.
   - Verify imported-record and SQL table counts from those receipts.
   - Check representative cold and warm EventRuntime/TeamRuntime reads against expected pre-migration behavior.
   - Confirm reads remain side-effect-free and that new writes continue to land in SQL.
   - Confirm no registered runtime is silently treated as migrated without a completion marker.

### Alpha 4 completion gate

Alpha 4's durable-state migration is complete when the production Workflow reaches complete and its final inventory/receipt verification succeeds for every registered EventRuntime and TeamRuntime. That event/team sweep is complete. Multiplexer and RemoteSessionRuntime are ephemeral-state managers and are excluded from this migration population. Representative production post-migration read/write verification remains outstanding.

A quota pause is an operational interruption, not a reason to redefine the migration as Alpha 5 work. Resume from recorded receipts after the quota window resets. Do not start a fresh full import that discards prior receipt history.

### Migration scope and remaining verification

The production Workflow enumerates the D1 EventRuntime and TeamRuntime registries, which represent all durable application state. The 4,419 receipts therefore account for the complete durable migration population. Multiplexer and RemoteSessionRuntime hold ephemeral coordination/session state and are intentionally excluded; no migration sweep or legacy-state proof is required for them.

### Explicitly not required to finish Alpha 4

- Replacing the first-pass schema with fully normalized typed tables for every match, alliance, team metric, or analytics field.
- Broad query/index tuning without representative measurements.
- Long-term raw-response retention and compaction policy decisions.
- Reworking every public response's cache validator as part of the SQL cutover.
- Rewriting the EventRuntime/TeamRuntime ownership model.

## Alpha 5 — schema evolution, optimization, and response validators

Alpha 5 takes advantage of the SQL-backed foundation. Its goal is to make the storage model efficient and intentional for the expected season-scale workload, not merely to move the existing records into SQL.

### 1. Schema development beyond Alpha 4

- Revisit the canonical provider-resource identity tuple; avoid treating provider URL/path strings as permanent relational identity.
- Identify high-value typed relational entities and columns for matches, alliances, event participation, team metrics, and analytics inputs/outputs.
- Decide which data remains JSON payloads and which deserves first-class columns and constraints.
- Normalize analytics storage where queryability or provenance materially benefits.
- Define additive, versioned schema migrations and compatibility/rollback behavior.
- Preserve the ownership split: EventRuntime owns event-level source observations and data points; TeamRuntime owns the higher-level team-season progression and resolved values built from those inputs. TeamRuntime references EventRuntime-owned data rather than copying canonical event records.

### 2. Query and operation optimization

- Measure real EventRuntime and TeamRuntime read/write patterns using representative event and team populations.
- Optimize projection queries, joins, indexes, and repository access patterns against those measurements.
- Evaluate index write amplification before adding indexes; an index must justify its row-write cost.
- Reduce redundant SQL reads/writes, avoid unnecessary revision churn, and batch related mutations transactionally.
- Establish explicit storage-growth, retention, and compaction policies for provider representations, revisions, and analytics history.
- Benchmark large events, multi-event teams, and multi-season histories, including worst-case object size and query cost.
- Keep within the account's actual Cloudflare row-read, row-write, storage, and per-object limits. SQL is not presumed cheaper merely because it is relational.

### 3. Provider and FieldView ETag behavior

Treat upstream provider validators and FieldView response validators as related but distinct layers.

- **Provider layer:** consistently send upstream If-None-Match when a stored provider ETag is available; handle 304 Not Modified as a freshness/attempt update without creating a new representation or advancing content revision.
- **FieldView runtime layer:** derive stable response ETags from the relevant canonical content revision or revision tuple. Accept If-None-Match at runtime entrypoints and return 304 Not Modified when the requested representation has not changed.
- **HTTP/API layer:** propagate conditional request headers through the Worker and frontend server-access paths; emit ETag headers on applicable event and team snapshot responses; expose the headers through CORS where browser clients need them.
- Keep provider ETags, validator generations, content revisions, and FieldView ETags semantically distinct. A provider validator change does not automatically mean canonical content changed.
- Cover changed content, unchanged content, missing validators, webhook reconciliation, stale responses, and cross-runtime revision dependencies with contract and integration tests.

Existing conditional event-route behavior is retained; Alpha 5 makes the behavior consistent across the applicable runtime response surfaces rather than assuming that one route's ETag support completes the work.

### 4. Existing Alpha 5 work

All other work already assigned to Alpha 5 remains there. This document clarifies that SQL schema refinement, query/write optimization, and comprehensive ETag behavior are Alpha 5 responsibilities; it does not silently remove or defer previously agreed Alpha 5 deliverables.

## Release acceptance criteria

### Alpha 4
- [x] All four runtime classes are configured as SQLite-backed Durable Objects and use the SQL storage adapter.
- [x] Production EventRuntime/TeamRuntime migration has a complete receipt for every registered identity.
- [x] Final Workflow inventory and receipt verification succeeds for the registered EventRuntime/TeamRuntime population.
- [x] Multiplexer and RemoteSessionRuntime are explicitly excluded as ephemeral-only managers; no durable migration is required.
- [ ] Representative production post-migration reads and writes pass for EventRuntime and TeamRuntime.
- [x] The event/team migration imports SQL records before removing legacy keys and only reports completion after writing the per-object migration marker.

### Alpha 5
- [ ] Schema refinements are justified by measured query and storage needs.
- [ ] EventRuntime and TeamRuntime ownership boundaries remain intact.
- [ ] Query plans, indexes, and write amplification are measured and documented.
- [ ] Retention/compaction and storage budgets are explicit.
- [ ] Provider conditional requests and FieldView ETag/If-None-Match/304 behavior are consistent and tested.
- [ ] Previously defined Alpha 5 deliverables are completed.

## Current operational note

Production reconciliation (2026-12-15): run `sql-storage-migration-resume-20261205-1` completed on 2026-12-07 at 03:10:01 UTC. Its final ledger records 4,419/4,419 registered EventRuntime and TeamRuntime targets, 68,027 imported records, and aggregate table counts of 25,335 runtime metadata, 30,954 provider resources, 2,575 immutable provider representations, and 9,163 analytics records. The 588 event and 3,831 team registry entries reconcile with 588 event and 3,831 team receipts. The migration Queue and DLQ had no visible messages at the 2026-12-15 audit. This completes the full durable EventRuntime/TeamRuntime migration population. Multiplexer and RemoteSessionRuntime are excluded as ephemeral-only managers; representative production read/write verification remains outstanding.
