# Durable Object SQLite persistence investigation

**Status:** Schema-v7 typed SQL projections are implemented on alpha-4 but are not yet production-deployed; production migration and read/write verification remain pending
**Decision:** use the existing SQLite-backed Durable Object classes and migrate their application records from the compatibility KV API into SQL
**Scope:** EventRuntime, TeamRuntime, Multiplexer, and RemoteSessionRuntime Durable Object databases

## Executive recommendation

Use the built-in SQLite API of the existing SQLite-backed Durable Object classes as the canonical store, retaining the runtime ownership boundaries. EventState and TeamState remain read-time projections and are never persisted as canonical snapshots.

The Wrangler configuration already declares all runtime classes as SQLite-backed. The migration is from the compatibility key/value API to explicit SQL tables inside each existing object database. Runtime SQL repositories preserve the existing storage interface during cutover; provider resource identities use a typed provider/scope/season/resource tuple rather than a serialized URL as the relational primary key.

SQLite is a good fit because each Durable Object already has a private, strongly consistent database and owns one aggregate's writes. Relational tables, indexes, transactions, and immutable source history make the existing revision/provenance model easier to query and audit. The expected benefit is correctness and queryability, not a reduction in billable row writes: Cloudflare bills SQLite row reads/writes, and its key-value methods on SQLite-backed objects are themselves backed by a hidden SQLite table and count toward those limits.

## Current persistence inventory

This section records the former key layout and its SQL destination.

### EventRuntime

EventRuntime formerly used the asynchronous key/value API. The SQL adapter now maps these records into the SQL tables below.

| Former key family | Meaning | SQL owner |
| --- | --- | --- |
| endpoint:<provider-relative-path> | Latest reconciled endpoint state, validators, freshness, and revisions | `provider_resources` |
| source:<path>:v<validatorRevision> | Immutable exact provider response version | `provider_representations` |
| event-key, registration/generation keys, revisions, bootstrap receipts | Runtime identity and fencing metadata | `runtime_metadata` |
| analytics publication, revision, status/error, invalidation/due keys, external team revisions | Analytics output and orchestration metadata | `analytics_records` |

Endpoint state deliberately distinguishes the exact HTTP provider representation (providerData) from the latest locally reconciled value (data). A TBA webhook can change the reconciled value without rewriting the exact response associated with the provider ETag. The SQL model must preserve that distinction.

A successful changed HTTP response advances the validator generation and creates a source version. The canonical endpoint revision advances only when the accepted representation changes canonical data. A 304 refreshes freshness metadata without replacing the retained payload.

### TeamRuntime

| Former key family | Meaning | SQL owner |
| --- | --- | --- |
| endpoint:<provider-relative-path> | Latest team-scoped TBA, Statbotics, and FRC Colors endpoint state | `provider_resources` |
| team-key, snapshot-revision, bootstrap receipts, active-event membership | Identity, source revision, and membership metadata | `runtime_metadata` |
| team-event-state, inputs, revisions, and team-season-analytics | Persisted purpose-specific analytics outputs and provenance | `analytics_records` |

The in-memory hotSnapshots and seasonAnalyticsCache maps are disposable caches. They are not canonical persistence.

Multiplexer client/topic subscription indexes and RemoteSession role claims are ephemeral coordination/session state. They may use SQLite-backed local storage for implementation convenience, but they are not durable application records, are not part of the EventRuntime/TeamRuntime migration inventory, and their legacy transient contents are intentionally excluded from durable persistence acceptance. Live WebSocket connections and serialized attachments remain managed by the Durable Object WebSocket APIs.

### D1 and KV are separate

D1 currently has two generic JSON record tables: discovery_records and system_records. They own discovery and operational/system records, not EventRuntime or TeamRuntime provider payloads. KV is documented as a small, disposable, non-authoritative projection/pointer store. Neither should become a shadow copy of the Durable Object canonical provider records.

Cloudflare Workflows retain their own execution history/state. Application-level bootstrap receipts, analytics run metadata, and other records should be persisted only where their owning repository/runtime contract says they belong.

## Proposed relational model

The implemented schema is defined in `workers/fieldview/src/runtime/sqlite-runtime-store.ts` and is initialized on Durable Object activation. It separates provider resource heads, immutable provider representations, analytics publications/outputs, and small runtime metadata. This keeps external DTO assembly in the existing projection code and avoids persisting EventState or TeamState snapshots.

### Shared runtime metadata

- schema_migrations(version PRIMARY KEY, applied_at)
- runtime_metadata(key PRIMARY KEY, value_json, updated_at)
- runtime_revisions(revision_kind, scope_key, revision, updated_at, PRIMARY KEY(revision_kind, scope_key))
- bootstrap_receipts(bootstrap_id PRIMARY KEY, season_year, acquired_at, snapshot_revision, resource_status, details_json)

Keep metadata rows small. Avoid one large serialized object for unrelated counters or lifecycle markers.

### Provider source history and current heads

- provider_resources(resource_id PRIMARY KEY, provider, resource_kind, scope_kind, scope_key, season_year, current_representation_id, status, etag, last_fetched_at, expires_at, last_attempt_at, last_webhook_at, validator_revision, content_revision, updated_at)
- provider_representations(representation_id PRIMARY KEY, resource_id REFERENCES provider_resources, validator_revision, retrieved_at, etag, payload_json, payload_digest, UNIQUE(resource_id, validator_revision))

Use typed identity columns and a unique constraint over canonical resource identity, for example provider + resource kind + scope kind + scope key + season year. Do not use a serialized URL or endpoint path as the permanent identity.

A provider 200 creates an immutable representation row and updates the resource head in one transaction after the network response has been validated against the captured validator generation. A 304 updates freshness/attempt metadata only; it does not create a representation or change content revision. A webhook reconciliation updates normalized/current records and webhook metadata but does not mutate the immutable HTTP representation or its ETag.

Keep validator_revision distinct from content_revision: a new provider validator generation is not necessarily a semantic data change.

### Normalized state and projections

Schema v6 removes the endpoint-state JSON envelope from `provider_resources`. That table is now a relational resource-head table with a SQL-assigned integer primary key; `storage_key` is only the runtime lookup alias, not a generated identity. `provider_representations.resource_id` and `team_metadata.source_resource_id` are integer foreign keys. The old canonical endpoint-key identity generator is no longer used for SQL primary or foreign keys.

EventRuntime writes and reads typed event metadata, event matches, alliance scores and team participation, score-breakdown metrics, videos, event rosters, Statbotics match rows and per-team pre/post-match EPA, team status/rankings, OPR/DPR/CCWM, playoff alliances and picks/declines, awards and recipients, district/advancement points and tiebreakers, and common media fields/team associations. TeamRuntime writes and reads global team metadata, season-event membership, and event-match references. Endpoint-state envelopes are reconstructed from scalar resource-head columns, provider-validator metadata, and typed domain projections. Immutable provider response tables retain raw JSON only as source archives; normalized rows are the canonical query model for supported projections. Repeated 304s or repeated writes of the same content revision do not rewrite domain rows.

The v5 migration backfills provider archives and typed projections from existing endpoint-state records before dropping `provider_resources.payload_json`. The v6 migration rebuilds the resource-head and provider-representation tables around SQL-assigned integer identities, remaps their foreign keys, and uses a synchronous SQLite transaction so the rebuild is atomic. Legacy KV import now passes through the same relational writer instead of inserting a second JSON-based endpoint store. The v7 migration backfills the new event-domain tables from immutable provider representations and is safe to rerun because normalized rows are revision-keyed and inserted idempotently.

The TBA event-predictions endpoint remains an opaque provider archive because the generated OpenAPI schema does not define its payload shape; variant-specific media details likewise remain in the immutable provider archive while common media fields and team associations are relational. Analytics publication snapshots also remain explicit publication payloads. These are bounded opaque/output records, not endpoint-state envelopes or substitutes for the typed projections above. EventRuntime and TeamRuntime continue to own separate scopes, and TeamRuntime stores references to event matches rather than copying EventRuntime-owned canonical event objects.

## Representative projection queries

The SQL projection layer should expose a small set of named repository queries, not arbitrary SQL at request handlers.

### EventState

EventRuntime reads the endpoint records for its registered event, then invokes the current domain normalizer to assemble FieldViewEventState in memory. A cache may be retained in disposable memory. A read never writes or calls a provider.

### TeamState

Within TeamRuntime:

1. Resolve the latest team source revision and current season.
2. Read team endpoint records and active-event membership.
3. Read TeamEventState publications and their input revision tuples.
4. Assemble FieldViewTeamState in memory.

Neither query calls a provider. A missing optional resource remains explicitly unavailable/unknown according to the existing domain contract; it must not be synthesized as zero or as a successful empty response.

## Indexes to evaluate

At minimum, evaluate indexes for:

- provider resource identity and current representation lookup;
- provider representation history by resource and validator revision;
- event teams by event/revision/team number;
- matches by event/revision/competition level/set/match;
- alliance membership by team key and event/match revision;
- event team metrics by event/revision/team;
- analytics runs by calculated time and publication status;
- analytics inputs by source resource/revision;
- findings by run/scope/severity;
- TeamEventState by team/event/revision.

Avoid indexing every JSON property. Measure actual projection and invalidation queries with representative season data before adding indexes.

## Transactions, concurrency, and consistency

- Never hold a SQLite transaction open across a provider network request or Workflow call.
- Cloudflare's SQL API is synchronous: consume each SQL cursor completely with toArray()/Array.from() before any await. A cursor resumed after an await does not provide a stable snapshot and may observe later writes.
- The compatibility adapter issues synchronous SQL calls inside the existing `storage.transaction()` operation boundaries. Cloudflare treats direct SQL calls on SQLite-backed objects as part of the active storage transaction. Never hold that callback across network or Workflow I/O.
- Capture the current content/validator revision before network I/O. After the response returns, begin a short transaction, reread the latest row, and reject stale responses whose validator generation has been superseded.
- Commit provider representation, normalized row changes, current-head pointer, and relevant revision increments atomically.
- A 304 is a freshness-only update. It must not create new normalized rows or increment content revision.
- A webhook and an HTTP refresh may overlap. Preserve immutable HTTP source payloads; reconcile the webhook against the latest accepted provider state and compare revisions inside the transaction.
- Analytics calculation may run outside the transaction using an immutable input manifest. Before publication, re-read all source revisions and external TeamRuntime revision references; reject or reschedule a stale result rather than publishing it.
- Reads use one consistent database view for the rows that compose a projection. Do not persist EventState/TeamState as canonical snapshots.
- Keep one owning runtime per aggregate. Cross-object coordination uses explicit messages and revision acknowledgements, not cross-object database access.

## Foreign keys and migrations

SQLite foreign keys should express relationships within one Durable Object database. Verify foreign-key enforcement in the Cloudflare runtime and in local tests; do not assume that a schema declaration alone proves enforcement. No foreign key can cross EventRuntime and TeamRuntime databases.

Use additive, versioned schema migrations with explicit migration records. A migration must be restartable and idempotent. Keep each migration bounded so a large event history cannot exceed a single invocation's CPU budget.

The implemented `legacy-kv-to-relational-v1` migration is explicitly invoked at `/internal/admin/durable-object-storage/migrate` with a JSON body containing one `kind` and `identity`. The Worker routes to one EventRuntime, TeamRuntime, shared Multiplexer, or a specified RemoteSessionRuntime. Import is bounded in pages, inserts only missing SQL records, removes legacy KV entries, then writes a completion marker. Reads remain side-effect-free and can read legacy data until the marker exists. Repeated calls are idempotent.

The migration is per object identity. The production Workflow enumerates the registered EventRuntime and TeamRuntime identities, which are the complete durable application-state population. The authenticated dispatcher also supports `multiplexer` (identity `shared`) and `remote-session` (six-digit session identity) for operational compatibility, but those managers hold ephemeral coordination/session state and are intentionally excluded from the durable migration workflow and acceptance gate. No one-off migration or legacy-state inspection is required for those ephemeral managers.

## Cost and platform constraints

Cloudflare documents that SQLite-backed Durable Object key-value methods use a hidden SQLite table and count as row reads/writes. Direct SQL does not make a write free: inserted/updated/deleted rows still count, and each index row updated by a write is an additional billable row write. Its advantage is relational constraints, indexed queries, and explicit transaction design; any operation reduction must come from fewer redundant reads/writes and better batching, not from assuming SQL statements are exempt from billing. Indexes therefore need a measured read benefit that justifies their extra write cost.

As of the Cloudflare documentation checked for this investigation:

- Workers Free includes 5 million SQLite-backed Durable Object row reads/day and 100,000 row writes/day, with 5 GB total account storage and a 1 GB per-Durable-Object storage cap. Workers Paid has no account storage cap and a 10 GB per-object cap.
- Deletes count as writes; setAlarm() also incurs a row write. This architecture does not use Durable Object alarm polling.
- Current documented SQL limits include 100 columns/table, 100 bound parameters/query, and an 8 MB maximum string/BLOB/table row size. Confirm plan-specific object/storage caps before implementation.
- Keep provider response records and analytics history within an explicit retention/compaction policy. Immutable history has a real storage cost and must not grow without bounds.

References:
- [Cloudflare SQLite-backed Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [Cloudflare Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [Cloudflare Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## Production migration reconciliation (2026-12-15)

The production run is `sql-storage-migration-resume-20261205-1`. Its D1 system-record ledger (`admin/storage-migration/runs/<run-id>/record.json`) records `status=completed`, `stage=complete`, and completion at **2026-12-07 03:10:01 UTC**. The final Workflow step writes that state only after re-enumerating both registries and validating the exact receipt identity set.

| Reconciliation measure | Verified result |
|---|---:|
| Registered EventRuntime identities | 588 |
| Registered TeamRuntime identities | 3,831 |
| Total event/team targets | 4,419 |
| Event migration receipts | 588 |
| Team migration receipts | 3,831 |
| Completed batches | 177 |
| Failed targets in final run | 0 |
| Imported legacy records | 68,027 |
| `runtime_metadata` rows | 25,335 |
| `provider_resources` rows | 30,954 |
| `provider_representations` rows | 2,575 |
| `analytics_records` rows | 9,163 |

The table counts sum to 68,027. The D1 registry counts, migration receipt counts, and live EventRuntime/TeamRuntime namespace object counts reconcile. At the 2026-12-15 audit, peeking the SQL migration Queue and its DLQ returned no visible messages.

### Representative object checks

All checks below were read-only and reported zero SQL row writes.

- EventRuntime `2026mawne`: migration marker `legacy-kv-to-relational-v1`, imported count 30; 3 runtime metadata, 13 provider resources, 11 immutable representations, and 3 analytics records. `PRAGMA foreign_key_check` returned no rows.
- TeamRuntime `frc3461`: migration marker `legacy-kv-to-relational-v1`, imported count 24; 6 runtime metadata, 11 provider resources, zero immutable representations, and 7 analytics records. `PRAGMA foreign_key_check` returned no rows.

The typed `event_*` and `team_*` domain tables remain empty in these objects because Alpha 4's migration imports the first-pass generic provider/runtime/analytics records. Per-match and per-entity relational population is a deliberate Alpha 5 schema refinement, not an Alpha 4 migration requirement.

Cloudflare rejected direct reads of the internal `_cf_KV` table and `PRAGMA integrity_check` with `SQLITE_AUTH`. Those checks are unavailable through the current SQL inspection API and are not claimed. The representative reads are not a substitute for the required production read/write smoke test; no production write test was performed during this audit.

### Remaining cutover gaps and data-quality findings

- The migration Workflow targets only EventRuntime and TeamRuntime. The live account also has one shared Multiplexer and ten RemoteSessionRuntime objects. The SQL schema is initialized for them, but no migration marker was found in the inspected Multiplexer or two RemoteSessionRuntime objects that reported stored data. That inventory flag does not prove legacy KV content exists; the hidden table is not directly readable. Migrate the shared Multiplexer and any active six-digit remote-session identities, or establish and record that no legacy application records remain.
- TeamRuntime `frc3461` contains provider-resource metadata rows whose `season_year` is incorrectly set to `3461` for Statbotics team-year and FRC Colors team-color resources. Their JSON payloads retain the correct upstream season/content, but the SQL identity metadata is inaccurate. Do not rely on this metadata for season filtering until the resource-identity mapping and affected rows are repaired. Preserve the existing Alpha 4 resource keys while planning that repair; do not change identity generation without a data migration.
- The SQL adapter's `delete()` path previously evaluated its migration-marker condition incorrectly and redundantly deleted the legacy KV key even after migration completion. Alpha 4 now checks whether the marker is absent before deleting the compatibility key; a regression test covers both pre- and post-marker behavior. This avoids unnecessary hidden-table writes after cutover.
- The latest Alpha 4 CI run (49589783181, commit `98cdff74be0845b94cb61aa36485cc52428f6cf7`) passed Worker bundle validation, Workflow contract tests, workspace/runtime tests, and TypeScript validation, including the new SQL delete regression tests. The non-blocking lint job remains red at 33 errors and 82 warnings. Production Smoke Tests run 49589783229 completed successfully. The code changes are committed to `alpha-4`; they have not been deployed to Production.

## Alpha 5 schema and optimization work

- Final canonical resource identity tuple and whether one provider response can back multiple normalized resource families.
- Which normalized fields deserve typed columns versus JSON payload columns.
- Retention policy for raw provider versions, old normalized revisions, and analytics runs.
- Whether immutable history is kept indefinitely or compacted after reproducibility requirements are met.
- Exact event/team revision semantics when a provider validator changes but canonical content does not.
- Migration fencing and recovery strategy for objects receiving webhooks while a migration is running.
- Whether TeamEventState history is stored as immutable revisions or only the current row plus source manifest.
- Expected event-size and multi-season growth benchmarks, including worst-case SQL query and object storage usage.

**Alpha 4 implementation and production status:** all four Durable Object classes use SQLite-backed storage APIs, but durable application persistence is owned by EventRuntime and TeamRuntime. Multiplexer and RemoteSessionRuntime hold ephemeral coordination/session state and are excluded from durable migration acceptance. The per-object import route, authenticated dispatcher, and bounded Queue/Workflow orchestrator are deployed. The registered EventRuntime/TeamRuntime production sweep completed after resuming from the daily row-write quota pause; the final run ledger verifies one receipt per registered durable identity. Representative event/team reads have been inspected, but a production post-migration write test has not been performed.

**Alpha boundary:** Alpha 4 owns the first-pass SQL schema, application-record migration, and cutover verification. Alpha 5 owns schema refinement beyond this compatibility-preserving first pass, measured query/write optimization, retention/compaction policy, and consistent provider/FieldView ETag behavior. See [Alpha 4 / Alpha 5 scope](ALPHA-4-ALPHA-5-SCOPE.md).
