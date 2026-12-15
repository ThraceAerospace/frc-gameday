# Alpha 4 Statbotics event collection follow-up

**Branch:** `feat/alpha4-statbotics-event-collections`  
**Status:** implementation plan; no runtime behavior changed

## Current acquisition shape

- EventRuntime owns the event-wide Statbotics `/matches?event=...` resource and currently requests it with `limit=1000&offset=0`.
- TeamRuntime owns per-team/year Statbotics `/team_events?team=...&year=...` resources.
- The provider client already exposes `getMatches(filters, limit, offset)` and `getTeamEvents(filters, limit, offset)`, so callers can request pages explicitly.
- The EventRuntime resource model currently treats the first `/matches` page as the event-wide match resource. It does not aggregate subsequent pages.
- The event-wide `/team_events?event=...` operation is not currently part of EventRuntime's endpoint set.

## Work to complete

1. Add provider-level tests for event-filtered `/team_events` and multi-page collection requests, including offsets and the 1000-record page ceiling.
2. Implement bounded, sequential pagination for event-wide Statbotics collections. Do not issue unbounded parallel page requests.
3. Aggregate pages into one logical EventRuntime representation before publishing it. Do not persist separate pages under the existing canonical resource identity: the SQL identity mapper intentionally omits pagination parameters, so page-specific writes would collide.
4. Preserve existing last-good data on a failed page; never publish a truncated collection as complete.
5. Define validator behavior for multi-page resources. A single page ETag must not be treated as a validator for the entire aggregate. Until a safe aggregate validator strategy exists, conditional requests should remain page-scoped or the collection should use an explicit freshness policy.
6. Add EventRuntime tests for exactly 1000 records, a second page, empty terminal page, provider failure mid-pagination, duplicate keys across page boundaries, and unchanged aggregate content.
7. Evaluate whether event-wide `/team_events` can replace or reduce per-team calls without changing TeamRuntime's ownership of longitudinal team-season state. Keep EventRuntime as owner of event-scoped source observations; TeamRuntime should consume references or derived compact data rather than duplicating canonical event records.

## Acceptance criteria

- All pages are fetched sequentially with explicit offsets and bounded page size.
- Incomplete page sequences cannot replace a last-good aggregate.
- One logical collection is stored and revisioned as one representation unless a separately reviewed page-aware identity model is introduced.
- Provider and FieldView ETags remain semantically distinct.
- Tests cover the pagination and failure cases above.
- No production deployment or data migration is part of this work.
