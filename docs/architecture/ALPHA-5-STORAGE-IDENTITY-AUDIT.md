# Alpha 5 storage identity audit

**Branch:** `alpha-5`  
**Status:** investigation; no schema or production changes  
**Scope:** generic SQLite runtime-store identity mapping and its interaction with provider pagination.

## Initial findings

### 1. Storage identity is derived from provider URL strings

`SqliteRuntimeStore` currently classifies keys by prefixes and derives `resource_id` through `canonicalResourceIdentity()`. The canonical identity parser infers the provider from route shape and extracts scope, season, and resource kind from URL paths/query parameters.

This is a transitional mapping, not yet a durable domain identity contract. It should be compared against generated provider operation identities and the EventRuntime/TeamRuntime ownership model before schema evolution.

### 2. Collection pagination is not represented in the canonical identity

The current identity builder deliberately does not include `limit` or `offset` in the canonical resource identity. That is sensible if a collection is fetched and stored as one fully aggregated representation. It is unsafe if individual pages are persisted independently: distinct page requests would resolve to the same `resource_id` and overwrite the same current resource head.

This matters before implementing Statbotics collection pagination or event-wide `/team_events` acquisition. Alpha 4 should aggregate pages into one logical endpoint representation, or Alpha 5 must define page-aware identities and an aggregate publication model. Do not persist pages independently under the current identity function.

Alpha 5 contract work tests that pagination parameters do not change the logical resource identity while content-affecting query filters do. The canonical identity builder includes stable, sorted filters and excludes scope dimensions only when they are actually encoded in the identity. A further audit found that `/matches?year=2026` is a valid generated-OpenAPI query shape even without an event or team scope; unconditionally excluding `year` would therefore collide with `/matches?year=2027` and the unfiltered collection. The identity parser now retains standalone `year` as a content filter while omitting it when it is already represented by an event/team-season identity. Regression coverage includes standalone year, event-scoped year, `elim`, TBA team-season paths, and FRC Colors versus TBA team route distinctions. This closes additional known collision classes, but does not replace the longer-term typed provider-operation identity design.

### 3. Provider inference and scope parsing are coupled to endpoint syntax

Provider identity is inferred from route names such as `matches`, `team_year`, `team_event`, and numeric `/team/{number}` paths. Scope and season extraction use a mixture of route-specific branches and regular-expression fallbacks. This is brittle when provider APIs add operations or alter query serialization.

The next design should use explicit provider + operation/resource identity supplied by typed provider adapters, with canonical scope dimensions (event, team, season) represented independently of URL serialization. URLs may remain diagnostic/request metadata, not the primary relational identity.

The Statbotics collection client previously exposed a handwritten filter subset that lagged the generated OpenAPI query contracts. Alpha 5 now derives separate `/matches` and `/team_events` filter types from their generated operation parameter schemas, excluding only transport pagination fields. This keeps the client surface aligned with the committed provider specification as additional valid filters are added.

A further collision audit found that route parsing could mistake a four-digit team number (for example `3461`) for a season on numeric FRC Colors `/team/{number}` paths and Statbotics `/team_year/{team}/{year}` paths. Team-route season extraction now examines only path segments after the team identifier, and SQL metadata projection follows the same route-aware rule. Regression tests cover both canonical identities and persisted `season_year` values.

### 4. Generic records and typed runtime schemas are not yet one coherent persistence model

The store currently writes generic records into `runtime_metadata`, `provider_resources`, `provider_representations`, and `analytics_records`, while EventRuntime and TeamRuntime also define dedicated typed tables. Alpha 5 needs an explicit mapping between the generic storage contract and those typed domain tables. Avoid adding parallel representations or indexes until read/write ownership, migration compatibility, and transaction boundaries are documented.

### 5. Observed runtime endpoint inventory

The inventory below is derived from the current Alpha 5 runtime call sites and provider-client path builders. It describes the actual emitted endpoint families, not every operation supported by the upstream APIs.

| Runtime owner | Provider | Endpoint shape | Logical scope |
|---|---|---|---|
| EventRuntime | TBA | `/event/{event_key}` | Event |
| EventRuntime | TBA | `/event/{event_key}/teams` | Event |
| EventRuntime | TBA | `/event/{event_key}/teams/statuses` | Event |
| EventRuntime | TBA | `/event/{event_key}/matches` | Event |
| EventRuntime | TBA | `/event/{event_key}/alliances` | Event |
| EventRuntime | TBA | `/event/{event_key}/oprs` | Event |
| EventRuntime | TBA | `/event/{event_key}/predictions` | Event |
| EventRuntime | TBA | `/event/{event_key}/rankings` | Event |
| EventRuntime | TBA | `/event/{event_key}/awards` | Event |
| EventRuntime | TBA | `/event/{event_key}/media` | Event |
| EventRuntime | TBA | `/event/{event_key}/district_points` | Event |
| EventRuntime | TBA | `/event/{event_key}/advancement_points` | Event |
| EventRuntime | Statbotics | `/matches?event={event_key}&limit={n}&offset={n}` | Event |
| TeamRuntime | TBA | `/team/{team_key}` | Team |
| TeamRuntime | TBA | `/team/{team_key}/districts` | Team |
| TeamRuntime | TBA | `/team/{team_key}/events/{year}` | Team + season |
| TeamRuntime | TBA | `/team/{team_key}/media/{year}` | Team + season |
| TeamRuntime | Statbotics | `/team_year/{team_number}/{year}` | Team + season |
| TeamRuntime | Statbotics | `/team_events?team={team_number}&year={year}&limit={n}&offset={n}` | Team + season |
| TeamRuntime | FRC Colors | `/team/{team_number}` | Team |

Current code paths also expose provider-client builders for Statbotics `/match/{key}` and `/team_event/{team}/{event}`, but the inspected EventRuntime and TeamRuntime resource lists do not currently acquire those singular operations. The Statbotics event-wide `/team_events?event=...` form is supported by the client/API but is not currently part of either runtime's resource list.

The Alpha 5 EventRuntime call site currently requests the first Statbotics `/matches` page (limit 1000, offset 0). Alpha 4's bounded aggregate-pagination implementation is intentionally separate until branch integration; it must be carried forward before Alpha 5 relies on the event collection as complete.

Identity mapping implications:

- TBA `/event/{event_key}/...` routes map to the event key and derive season from the event key.
- TBA `/team/{team_key}/...` routes map to the team key; the year segment is a season dimension when present.
- Statbotics `/matches` uses the `event` query dimension for event scope.
- Statbotics `/team_events` uses `team` + `year` for team-season scope, or `event` for event scope.
- FRC Colors numeric `/team/{team_number}` routes must remain distinguishable from TBA's alphanumeric `/team/{team_key}` routes.

This inventory identifies the current contract boundary. It does not authorize adding new provider acquisition, changing runtime ownership, or evolving the SQL schema.

## Proposed investigation sequence

1. Inventory every key prefix and endpoint shape emitted by EventRuntime and TeamRuntime. **Completed as a source-level inventory; revisit when resource lists change.**
2. Build a table of current key -> provider -> operation -> scope -> season -> logical resource identity mappings, including query-order variants and pagination. **Initial mapping recorded above; property coverage remains in progress.**
3. Add property/contract tests for identity stability, collision resistance, and pagination behavior before changing the schema.
4. Decide whether provider response pages are one aggregated representation or independently versioned page resources.
5. Specify how typed EventRuntime/TeamRuntime records reference provider representations without duplicating canonical data.
6. Measure current query and write patterns before proposing indexes or compaction.

## Guardrails

- No production D1 or Durable Object SQL reads as part of this static audit.
- No production data mutation, migration execution, schema rollout, or deployment.
- Keep EventRuntime as owner of event-scoped source observations and match evidence; TeamRuntime owns longitudinal team-season progression and references event-owned records.
- Keep provider ETags/validator revisions distinct from content revisions and FieldView response ETags.
- Do not treat a successful TypeScript build as proof of relational identity correctness.
