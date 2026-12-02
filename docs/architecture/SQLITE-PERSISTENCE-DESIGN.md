# Durable Object SQLite persistence investigation

**Status:** Alpha 4 design only; no persistence migration is included  
**Decision target:** Alpha 5  
**Scope:** EventRuntime and TeamRuntime Durable Object databases

## Executive recommendation

Use the built-in SQLite API of the existing SQLite-backed Durable Object classes as the long-term relational store, while retaining the current one-EventRuntime-per-event and one-TeamRuntime-per-team/year ownership boundaries for the Alpha 5 migration.

Do not migrate during Alpha 4. First settle canonical resource identity and version semantics, then migrate each object's existing key/value records into typed relational tables. Do not make serialized endpoint paths the permanent primary identity.

SQLite is a good fit because each Durable Object already has a private, strongly consistent database and owns one aggregate's writes. Relational tables, indexes, transactions, and immutable source history make the existing revision/provenance model easier to query and audit. The expected benefit is correctness and queryability, not a reduction in billable row writes: Cloudflare bills SQLite row reads/writes, and its key-value methods on SQLite-backed objects are themselves backed by a hidden SQLite table and count toward those limits.

## Current persistence inventory

This section describes the Alpha 4 code, not the proposed target.

### EventRuntime

EventRuntime uses the asynchronous Durable Object key/value storage interface, despite its class being declared as SQLite-backed in workers/fieldview/wrangler.toml. It does not currently use ctx.storage.sql.

| Current key family | Current meaning | Proposed SQL owner |
| --- | --- | --- |
| endpoint:<provider-relative-path> | Latest endpoint state: reconciled data, exact provider data, ETag, fetch/expiry/attempt/webhook times, canonical revision and validator revision | provider_resources head plus normalized domain rows |
| source:<path>:v<validatorRevision> | Immutable exact provider response versions created for accepted modified HTTP responses | provider_representations |
| event-key, registration/generation keys | Runtime identity and registration fencing | runtime_metadata |
| snapshot-revision | Event source/projection revision | runtime_revisions |
| bootstrap:accepted:<year> | Idempotent bootstrap receipt and acquisition status | bootstrap_receipts |
| analytics:publication, analytics:revision, status/error keys | Last committed analytics publication and status | analytics_runs, analytics_publications |
| analytics:invalidation, analytics:due-at, enabled key | Pending invalidation and dispatch metadata | analytics_work |
| team-state-revision:<team>, team-event-revision:<team> | External TeamRuntime revisions consumed by event analytics | analytics_inputs revision references |

Endpoint state deliberately distinguishes the exact HTTP provider representation (providerData) from the latest locally reconciled value (data). A TBA webhook can change the reconciled value without rewriting the exact response associated with the provider ETag. The SQL model must preserve that distinction.

A successful changed HTTP response advances the validator generation and creates a source version. The canonical endpoint revision advances only when the accepted representation changes canonical data. A 304 refreshes freshness metadata without replacing the retained payload.

### TeamRuntime

| Current key family | Current meaning | Proposed SQL owner |
| --- | --- | --- |
| endpoint:<provider-relative-path> | Latest team-scoped TBA, Statbotics, and FRC Colors endpoint state | provider_resources and normalized team rows |
| team-key, snapshot-revision | Team identity and source revision | runtime_metadata, runtime_revisions |
| bootstrap:accepted:<year> | Idempotent initial team-resource acquisition receipt | bootstrap_receipts |
| team-event-state:<event> | Persisted TeamEventState analytics publication for one team/event | team_event_analytics |
| team-event-state:<event>:inputs | Source revisions and publication status used to create that TeamEventState | analytics_inputs |
| team-event-revision:<event> | Monotonic TeamEventState revision | runtime_revisions / analytics publication revision |
| active-event membership key | Team's current active-event set | active_event_memberships |
| team-season-analytics:<year> | Season analytics publication cache | team_season_analytics with explicit source revision tuple |

The in-memory hotSnapshots and seasonAnalyticsCache maps are disposable caches. They are not canonical persistence.

### D1 and KV are separate

D1 currently has two generic JSON record tables: discovery_records and system_records. They own discovery and operational/system records, not EventRuntime or TeamRuntime provider payloads. KV is documented as a small, disposable, non-authoritative projection/pointer store. Neither should become a shadow copy of the Durable Object canonical provider records.

Cloudflare Workflows retain their own execution history/state. Application-level bootstrap receipts, analytics run metadata, and other records should be persisted only where their owning repository/runtime contract says they belong.

## Proposed relational model

The following is a logical schema, not migration SQL. Final column types, indexes, and migration versions belong in Alpha 5 after the resource identity decision is settled.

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

### Normalized domain records

Use versioned, typed records for the stable domain entities needed to build EventState and TeamState without contacting providers:

- events(event_key, revision, source_resource_id, name, dates, timezone, attributes_json, PRIMARY KEY(event_key, revision))
- event_teams(event_key, revision, team_key, team_number, attributes_json, PRIMARY KEY(event_key, revision, team_key))
- matches(event_key, match_key, revision, comp_level, set_number, match_number, scheduled_time, predicted_time, actual_time, winning_alliance, source_resource_id, attributes_json, PRIMARY KEY(event_key, match_key, revision))
- match_alliances(event_key, match_key, match_revision, color, score, PRIMARY KEY(event_key, match_key, match_revision, color), FOREIGN KEY(event_key, match_key, match_revision) REFERENCES matches)
- match_alliance_teams(event_key, match_key, match_revision, color, team_key, ordinal, PRIMARY KEY(event_key, match_key, match_revision, color, team_key), FOREIGN KEY(...) REFERENCES match_alliances)
- event_team_metrics(event_key, revision, team_key, opr, dpr, ccwm, ranking_json, source_resource_id, PRIMARY KEY(event_key, revision, team_key))

The schema should add typed columns for fields that are filtered, joined, ordered, or aggregated. Keep provider-specific or rarely queried remainder fields in JSON columns rather than creating a column for every upstream field. Preserve raw provider payloads in provider_representations; normalized rows are not substitutes for source history.

TeamRuntime stores team-owned normalized resources and team/event analytics in its own database. Do not duplicate full EventRuntime-owned canonical entities into TeamRuntime. Cross-runtime references are explicit keys and revision values.

### Analytics and provenance

- analytics_runs(run_id PRIMARY KEY, engine_version, definition_set_version, calculated_at, status, input_digest, warnings_json)
- analytics_inputs(run_id, input_key, provider, resource_id, source_representation_id, source_revision, fetched_at, record_count, included_count, excluded_count, availability_status, PRIMARY KEY(run_id, input_key), FOREIGN KEY(run_id) REFERENCES analytics_runs)
- analytics_metrics(run_id, definition_key, definition_version, scope_kind, scope_key, metric_key, value_numeric, value_text, unit, sample_size, status, details_json, PRIMARY KEY(run_id, definition_key, scope_kind, scope_key, metric_key))
- analytics_findings(run_id, finding_key, scope_kind, scope_key, category, severity, evidence_json, PRIMARY KEY(run_id, finding_key))
- match_analytics(run_id, match_key, analysis_json, flags_json, PRIMARY KEY(run_id, match_key))
- team_event_analytics(run_id, event_key, team_key, source_event_revision, source_team_revision, team_event_revision, analytics_json, PRIMARY KEY(run_id, event_key, team_key))
- analytics_publications(publication_kind PRIMARY KEY, current_run_id REFERENCES analytics_runs, revision, published_at)

Analytics inputs must identify the exact provider representation or source revision used. EventRuntime may record TeamRuntime revision numbers as external references, but SQLite cannot enforce a foreign key into another Durable Object's private database. The publication validator must compare those external revisions before committing.

Keep historical runs and source references immutable. A new calculation creates a new run/publication revision; it must not silently overwrite the evidence behind an earlier published result.

## Representative projection queries

The SQL projection layer should expose a small set of named repository queries, not arbitrary SQL at request handlers.

### EventState

Within the EventRuntime read boundary:

1. Resolve the latest committed event revision.
2. Read the event row for that revision.
3. Read event teams and event team metrics for that revision, ordered by team number.
4. Read latest match revisions for the event, ordered by competition level, set number, and match number.
5. Read alliance rows and team membership for those match revisions.
6. Read current provider resource status/ETag metadata needed to construct source provenance.
7. Assemble the existing FieldViewEventState contract in TypeScript.

### TeamState

Within TeamRuntime:

1. Resolve the latest team source revision and season.
2. Read the team and team-scoped normalized resources.
3. Read active-event membership.
4. Read the latest TeamEventState publication and its input revision tuple for each relevant event.
5. Assemble the existing FieldViewTeamState contract.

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
- Use ctx.storage.transactionSync() for a group of SQL statements that must commit or roll back atomically. Its callback must be synchronous; sql.exec() cannot execute BEGIN, COMMIT, or SAVEPOINT statements. Do not use an async callback or await inside transactionSync().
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

The Alpha 5 migration should:

1. Fence writes for the target object while capturing a consistent legacy key/value snapshot.
2. Decode and validate each current endpoint state, immutable source version, revision, bootstrap receipt, and analytics publication.
3. Map endpoint-path keys to typed canonical resource identities.
4. Insert source and normalized rows with preserved timestamps, ETags, validator generations, content revisions, and publication references.
5. Rebuild projections from SQL and compare their serialized domain outputs with the pre-migration projections.
6. Verify row counts, uniqueness, foreign-key checks, revision monotonicity, and sample historical analytics reproducibility.
7. Commit a schema/data migration marker only after all checks pass; retain a documented rollback/recovery path.
8. Remove the old key/value compatibility path after all runtime consumers and tests use the new schema. Do not keep endpoint-path keys as a permanent second identity system.

No dual-write compatibility layer is proposed for Alpha 4. The migration and cutover mechanism is an Alpha 5 implementation decision.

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

## Unresolved Alpha 5 decisions

- Final canonical resource identity tuple and whether one provider response can back multiple normalized resource families.
- Which normalized fields deserve typed columns versus JSON payload columns.
- Retention policy for raw provider versions, old normalized revisions, and analytics runs.
- Whether immutable history is kept indefinitely or compacted after reproducibility requirements are met.
- Exact event/team revision semantics when a provider validator changes but canonical content does not.
- Migration fencing and recovery strategy for objects receiving webhooks while a migration is running.
- Whether TeamEventState history is stored as immutable revisions or only the current row plus source manifest.
- Expected event-size and multi-season growth benchmarks, including worst-case SQL query and object storage usage.

**Alpha 4 conclusion:** SQLite-backed Durable Objects are the recommended persistence direction. The existing classes already use the SQLite backend, but the application currently uses the key/value compatibility API rather than relational SQL. Move to explicit SQL tables in Alpha 5 only after canonical resource identity and versioning contracts are agreed.
