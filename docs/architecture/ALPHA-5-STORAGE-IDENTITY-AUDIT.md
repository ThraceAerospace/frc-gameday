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

Alpha 5 contract work now explicitly tests that pagination parameters do not change the logical resource identity while content-affecting query filters do. The canonical identity builder includes stable, sorted non-scope filters (for example Statbotics `elim=true/false`) and excludes only pagination and scope dimensions already represented in the identity. This closes one known collision class, but does not replace the longer-term typed provider-operation identity design.

### 3. Provider inference and scope parsing are coupled to endpoint syntax

Provider identity is inferred from route names such as `matches`, `team_year`, `team_event`, and numeric `/team/{number}` paths. Scope and season extraction use a mixture of route-specific branches and regular-expression fallbacks. This is brittle when provider APIs add operations or alter query serialization.

The next design should use explicit provider + operation/resource identity supplied by typed provider adapters, with canonical scope dimensions (event, team, season) represented independently of URL serialization. URLs may remain diagnostic/request metadata, not the primary relational identity.

### 4. Generic records and typed runtime schemas are not yet one coherent persistence model

The store currently writes generic records into `runtime_metadata`, `provider_resources`, `provider_representations`, and `analytics_records`, while EventRuntime and TeamRuntime also define dedicated typed tables. Alpha 5 needs an explicit mapping between the generic storage contract and those typed domain tables. Avoid adding parallel representations or indexes until read/write ownership, migration compatibility, and transaction boundaries are documented.

## Proposed investigation sequence

1. Inventory every key prefix and endpoint shape emitted by EventRuntime and TeamRuntime.
2. Build a table of current key -> provider -> operation -> scope -> season -> logical resource identity mappings, including query-order variants and pagination.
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
