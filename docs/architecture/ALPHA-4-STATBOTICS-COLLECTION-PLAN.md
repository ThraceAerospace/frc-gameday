# Alpha 4 Statbotics event collection follow-up

**Branch:** `alpha-4`  
**Status:** implementation and regression coverage complete; awaiting CI for the latest edge-case tests; no production deployment or data migration

## Current acquisition shape

- EventRuntime owns the event-wide Statbotics `/matches?event=...` resource and requests it in pages of 1000.
- TeamRuntime owns per-team/year Statbotics `/team_events?team=...&year=...` resources.
- The provider client already exposes `getMatches(filters, limit, offset)` and `getTeamEvents(filters, limit, offset)`, so callers can request pages explicitly.
- EventRuntime fetches `/matches?event=...` sequentially until a short terminal page, then publishes only the completed aggregate.
- The event-wide `/team_events?event=...` operation is not currently part of EventRuntime's endpoint set.

## Implemented on Alpha 4

- EventRuntime aggregates all event-wide Statbotics match pages before storing one logical endpoint representation.
- Page requests are sequential, with a 1000-record page size. There is no arbitrary page-count ceiling; safe-integer offset validation and repeated-full-page/no-progress detection prevent numeric overflow and endless pagination without imposing a provider-size assumption.
- Identical duplicate match keys are deduplicated. Conflicting duplicate keys and malformed records reject the aggregate.
- A failed later page rejects the entire refresh and leaves the last-good aggregate intact. A first-page 404 remains unavailable; a later-page failure is retryable and cannot make a partial aggregate available.
- Page ETags are neither sent nor stored as an aggregate validator. The synthetic aggregate has no provider ETag. Cache freshness uses the minimum `max-age` only when every page supplies one; otherwise the aggregate has no expiry hint.
- Provider tests cover event-wide versus team-scoped `team_events` request shapes. EventRuntime tests cover sequential pages, a collection extending beyond 100 pages, terminal pages, duplicate handling, conflicting duplicates, malformed payloads, first-page and later-page 404 behavior, later-page failure safety, unchanged content revisions, page ETag separation, repeated-page detection, safe cache freshness, and safe-integer offset handling in the implementation.

## Remaining work

1. Add provider-level tests for event-filtered `/team_events` and multi-page collection requests, including offsets and the 1000-record page ceiling.
2. Review the aggregate freshness policy against live Statbotics mirror behavior. The implementation intentionally sends no page conditional validators, never promotes a page ETag to the aggregate, and uses the minimum page `max-age` only when every page supplies one; otherwise the aggregate has no expiry hint.
3. Evaluate whether event-wide `/team_events` can replace or reduce per-team calls without changing TeamRuntime's ownership of longitudinal team-season state. Keep EventRuntime as owner of event-scoped source observations; TeamRuntime should consume references or derived compact data rather than duplicating canonical event records.
4. Carry the completed Alpha 4 pagination implementation forward during Alpha 5 integration only after branch review; do not independently persist pages under the current canonical resource identity because pagination parameters are intentionally excluded.

## Acceptance criteria

- All pages are fetched sequentially with explicit offsets and a bounded page size, without an arbitrary page-count ceiling.
- Incomplete page sequences cannot replace a last-good aggregate.
- One logical collection is stored and revisioned as one representation unless a separately reviewed page-aware identity model is introduced.
- Provider and FieldView ETags remain semantically distinct.
- Regression tests cover malformed data, pagination termination, duplicate handling, failure recovery, cache freshness, and revision behavior.
- No production deployment or data migration is part of this work.
