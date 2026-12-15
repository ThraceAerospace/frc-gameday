# Alpha 4 Statbotics event collection follow-up

**Branch:** `alpha-4`  
**Status:** implementation in progress; no production deployment or data migration

## Current acquisition shape

- EventRuntime owns the event-wide Statbotics `/matches?event=...` resource and currently requests it with `limit=1000&offset=0`.
- TeamRuntime owns per-team/year Statbotics `/team_events?team=...&year=...` resources.
- The provider client already exposes `getMatches(filters, limit, offset)` and `getTeamEvents(filters, limit, offset)`, so callers can request pages explicitly.
- EventRuntime fetches `/matches?event=...` sequentially in pages of 1000 until a short terminal page, with no arbitrary page-count ceiling, and publishes only the completed aggregate.
- The event-wide `/team_events?event=...` operation is not currently part of EventRuntime's endpoint set.

## Implemented on Alpha 4

- EventRuntime aggregates all event-wide Statbotics match pages before storing one logical endpoint representation.
- Page requests are sequential; pagination stops at the first page shorter than 1000 records. There is no fixed page-count cap; safe-integer offset validation and repeated-full-page detection guard against non-progress without imposing a provider-size assumption.
- Identical duplicate match keys are deduplicated. Conflicting duplicate keys and malformed records reject the aggregate.
- A failed later page rejects the entire refresh and leaves the last-good aggregate intact. A first-page 404 remains unavailable; a later-page failure is retryable.
- Page ETags are neither sent nor stored as an aggregate validator. The synthetic aggregate has no provider ETag; cache freshness uses the minimum `max-age` only when every page supplies one.
- Provider tests cover event-wide versus team-scoped `team_events` request shapes; EventRuntime tests cover sequential pages beyond 100 pages, terminal pages, duplicate handling, page ETag separation, repeated-page detection, and failure-safe publication.

## Remaining work

1. Add provider-level tests for event-filtered `/team_events` and multi-page collection requests, including offsets and the 1000-record page ceiling.
2. Extend tests for unchanged aggregate content, empty terminal pages, safe-integer offset exhaustion, and first-page versus later-page 404 handling.
3. Aggregate pages into one logical EventRuntime representation before publishing it. Do not persist separate pages under the existing canonical resource identity: the SQL identity mapper intentionally omits pagination parameters, so page-specific writes would collide.
5. Review the aggregate freshness policy against live Statbotics mirror behavior. The current implementation sends no page conditional validators, never promotes a page ETag to the aggregate, and uses the minimum page `max-age` only when every page supplies one; otherwise the aggregate has no expiry hint.
6. Add any missing regression coverage for exactly-full final pages, unchanged aggregate content, repeated pages, and offset safety.
7. Evaluate whether event-wide `/team_events` can replace or reduce per-team calls without changing TeamRuntime's ownership of longitudinal team-season state. Keep EventRuntime as owner of event-scoped source observations; TeamRuntime should consume references or derived compact data rather than duplicating canonical event records.

## Acceptance criteria

- All pages are fetched sequentially with explicit offsets and bounded page size, without an arbitrary page-count ceiling.
- Incomplete page sequences cannot replace a last-good aggregate.
- One logical collection is stored and revisioned as one representation unless a separately reviewed page-aware identity model is introduced.
- Provider and FieldView ETags remain semantically distinct.
- Tests cover the pagination and failure cases above.
- No production deployment or data migration is part of this work.
