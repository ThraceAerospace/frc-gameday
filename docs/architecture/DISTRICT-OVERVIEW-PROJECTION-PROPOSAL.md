# District overview projection — architecture proposal

- **Status:** Proposed; requires owner review before implementation
- **Scope:** Combined district overview (standings, events, participating teams)
- **Related decisions:** ADR-0009, ADR-0016, ADR-0020
- **Related issue:** #26

## Problem and decision boundary

The product decision for #26 is a combined district overview. The existing canonical ownership model deliberately has no district Durable Object or district-owned canonical aggregate.

There is an important distinction between the existing decisions:

- **ADR-0009** is the decision that currently prohibits district-specific acquisition, a district directory/query surface, and a district product capability.
- **ADR-0016**, as clarified by ADR-0020, already permits a minimal, bounded, versioned, explicitly non-authoritative consumer read projection. It does not require a district runtime or a second canonical store.

Accordingly, ADR-0016 does not need to be weakened to make a district overview possible. The decision requiring owner approval is whether to amend ADR-0009 to permit one narrow read capability.

This proposal does not authorize runtime, schema, provider, or deployment changes. It defines the smallest candidate contract for review.

## Proposed ownership model

Keep EventRuntime and TeamRuntime as the only canonical domain owners:

- EventRuntime remains authoritative for event records, event participation, matches, event rankings, and event-scoped observations.
- TeamRuntime remains authoritative for team identity, team/year records, and team-season progression.
- Neither runtime gains district-owned canonical records or a district-wide write path.

Introduce no DistrictRuntime and no third class of Durable Object.

If approved, a dedicated DISTRICT_OVERVIEW_PROJECTION Workflow would own acquisition orchestration and publication of a read-only projection into the existing D1-backed system/read-model store. That projection is a disposable materialized view, not a canonical domain record and not a second copy of EventRuntime or TeamRuntime state.

The projection is limited to the fields needed by the combined overview:

- District identity and display metadata.
- District event keys and minimal event display metadata.
- Participating team keys.
- TBA-published district ranking rows and the fields required to display standings.
- Per-resource source, revision/ETag, freshness, and availability metadata.

Do not copy full Team, Event, Match, TeamEventState, or EventState objects into the projection. Team and event links resolve through their canonical owner routes when a user navigates away from the overview.

## Acquisition contract

Use TBA as the source of truth for district membership and standings. The generated TBA OpenAPI contract already describes district, district-events, district-teams, and district-rankings operations. If this proposal is approved, expose them through named TBAApiClient operations derived from generated operation IDs and paths; do not add hand-maintained URL strings or a parallel endpoint registry.

For one (season_year, district_key) projection, acquire only the finite district-scoped resources needed for the page:

1. District metadata.
2. District events.
3. District teams.
4. District rankings.

This is a fixed, bounded request set per district refresh. Do not enumerate every team and then fetch each team's district history. Do not fan out into every EventRuntime or TeamRuntime. Do not fetch event details, team profiles, or match data as part of district projection generation.

A season-level workflow may enumerate the year's districts once using the generated TBA district-list operation, then dispatch one projection execution per district. Projection refreshes are scheduled/background work, not page-triggered work. A single district refresh must be independently retryable and must not block publication of other districts.

Use provider conditional requests where supported. Persist per-resource ETag/revision and last-success metadata in the projection store. A failed resource refresh must not erase its last-known-good projection.

## Read contract

Expose one read-only runtime endpoint keyed by both year and district key, conceptually:

GET /districts/{season_year}/{district_key}

The endpoint reads only the published D1 projection. It performs no TBA request, no Durable Object fan-out, no polling, and no write-on-read refresh.

The response must preserve year/district isolation and include:

- Projection revision and generated timestamp.
- District metadata.
- Events and participating teams.
- TBA standings without locally recomputing or re-ranking them.
- Per-resource freshness/availability metadata.
- A top-level complete, partial, stale, or unavailable status derived from the underlying resource states.

The web page must render the state it receives. A missing or stale projection is not permission to call TBA from the page. It should display a clear unavailable/stale state and rely on the background workflow to recover.

## Bounds and failure behavior

- The primary key is (season_year, district_key); never infer the year from a district key alone.
- One refresh makes a fixed number of district-scoped provider requests. No per-team or per-event request fan-out is allowed.
- Store only the selected, typed projection fields and source metadata; do not persist raw provider response bodies in this read model.
- Validate response shape and resource identity against the requested year/district before publishing.
- Publish a new projection revision atomically only after all required resources have been validated. If one optional resource is unavailable, publish a partial revision with its failure state while retaining its last-known-good data where safe.
- A 404/unknown district is distinct from a provider outage, a not-yet-acquired projection, and a stale last-known-good projection.
- Keep the existing one-hour page revalidation behavior as a presentation cache only; it is not the acquisition schedule or freshness authority.

## Why this is preferable to a district runtime

A district is a provider-defined grouping that spans EventRuntime- and TeamRuntime-owned entities. A dedicated district Durable Object would introduce a third canonical owner and invite duplicated event/team records. A projection avoids that ownership expansion while providing a bounded read capability.

The fixed district-scoped acquisition set also avoids the unbounded fan-out that would result from deriving standings by reading every team or every event at page request time.

## Required approval and implementation sequence

1. Owner review of this proposal and an explicit decision to amend ADR-0009's current prohibition narrowly for this projection.
2. If approved, record the decision in a new accepted ADR; keep ADR-0016 unchanged because its projection allowance already covers this pattern.
3. Add generated-contract-backed named TBA district operations and provider tests.
4. Add the D1 projection schema and repository with year/district isolation and per-resource freshness.
5. Add the dedicated Workflow, with bounded retries and independent per-district execution.
6. Add the read-only Worker endpoint and contract tests proving it never calls providers or Durable Objects.
7. Replace the placeholder district page with the combined overview and explicit partial/stale/unavailable rendering.
8. Validate representative current and historical district data before enabling scheduled production acquisition.

Until steps 1–2 are approved, do not implement the provider acquisition, schema, Workflow, endpoint, or page against this proposal.
