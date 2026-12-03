# ADR-0021: Team and event runtimes form a data-resolution hierarchy

- **Status:** Accepted
- **Date:** 2026-12-03
- **Scope:** EPA observations, event analytics, team analytics, EventRuntime, TeamRuntime
- **Supersedes:** Conflicting calculation-ownership and cross-runtime composition details in ADR-0011 and ADR-0016. Their canonical identity and single-owner storage invariants remain in force.

## Context

EventRuntime and TeamRuntime are separate Durable Objects with separate SQLite databases and intentionally different populations. There are fewer than 400 EventRuntimes and at least several thousand TeamRuntimes. Their boundary should reflect the resolution and time horizon of the data, not merely the noun in a metric's name.

A competition produces detailed observations: individual matches, alliance rosters, match-level predictions, and pre-/post-match EPA. A team's history is a higher-level view assembled across events and seasons. Requiring TeamRuntime to retain every match observation would duplicate event detail across thousands of team databases and blur the ownership boundary.

Statbotics also exposes lower-resolution team/year and team/event EPA records independently of its event match collection. Those observations are useful directly to a team's longitudinal record and belong with the team.

## Decision

### 1. Resolution is the primary ownership boundary

**EventRuntime owns event-level evidence and its individual data points. TeamRuntime owns the team's final, longitudinal values.**

- EventRuntime is the detailed, event-local layer: what happened, match by match, at a particular competition.
- TeamRuntime is the higher-level team layer: how the team's performance stands and progresses from event to event and season to season.
- A metric's owner is determined by the resolution and purpose of the persisted representation, not only by whether its subject happens to be a team.

### 2. EPA ownership

| Representation | Owner | Rule |
|---|---|---|
| Statbotics team/year EPA and components | TeamRuntime | Coarse season-level team observation. |
| Statbotics team/event EPA and components | TeamRuntime | Coarse event-level team observation used in longitudinal history. |
| Statbotics match pre-match EPA | EventRuntime | Match-specific observation associated with the canonical event match. |
| Statbotics match post-match EPA | EventRuntime | Match-specific observation associated with the canonical event match. |
| Match EPA changes and per-match component changes | EventRuntime | Derived from the match-level observations; retain event/match provenance. |
| Team event-level final values | TeamRuntime | Compact values for one team's event performance, not a copy of every match observation. |
| Team season-level final values and progression | TeamRuntime | Aggregations over the team's event-level values and coarse season observations. |

The fact that a Statbotics team/event observation names an event does not make it an EventRuntime match observation. Its lower resolution and team-history purpose make it TeamRuntime-owned.

TBA event-wide OPR, DPR, and CCWM remain EventRuntime-owned provider observations: TBA supplies them as an event-wide collection, and they describe the event's participant population. EventRuntime associates them with its event-team records.

### 3. Runtime responsibilities

**EventRuntime**
- Acquires and retains event-scoped provider endpoint responses.
- Owns canonical event matches, alliance rosters, and match-by-match EPA observations.
- Calculates event/match/alliance analytics that depend on the detailed event evidence.
- Exposes compact, versioned team-event evidence/summary results when TeamRuntime needs them for a team-level aggregation.
- Does not own a team's cross-event or season progression.

**TeamRuntime**
- Acquires and retains team/year Statbotics records, including season-level and event-level EPA observations.
- Owns the team's event history and match participation references.
- Owns final team-event and team-season values and progression.
- Aggregates compact event-level results across the team's history; it does not need to retain a second copy of every event match observation.
- May resolve detailed event evidence through EventRuntime when a calculation genuinely requires it, but detailed observations remain owned by EventRuntime.

### 4. Cross-runtime exchange

The runtimes have separate SQLite databases. Cross-runtime relationships are logical references, never direct foreign keys or direct reads into another runtime's storage.

When TeamRuntime needs event-derived evidence:
1. It identifies the relevant event using its own team event history.
2. A background orchestration operation obtains a bounded, versioned result through the EventRuntime owner interface.
3. The result identifies the event, team, calculation/definition version, source event revision, and coverage/status.
4. TeamRuntime uses that compact result to update its own final event/season values and records provenance to the EventRuntime revision.
5. Reprocessing is idempotent. A failed or partial refresh does not erase the last usable team result.

Do not make ordinary public snapshot reads synchronously fan out across EventRuntimes. Do not copy complete EventState, match collections, or match-level EPA histories into TeamRuntime merely to simplify reads.

### 5. Calculation placement

- Match- and alliance-level calculations that depend on individual match observations execute in EventRuntime.
- Event-wide calculations and event-population comparisons execute in EventRuntime.
- Team event and season final values are owned and published by TeamRuntime.
- TeamRuntime may aggregate compact EventRuntime-produced event results across events. It should not recalculate event-local match analytics from copied raw match records.
- EventRuntime may aggregate or rank TeamRuntime-owned final values for an event-wide view, but it must not become their authoritative owner.

### 6. Provenance and freshness

Every persisted team final value must identify the source observation/result revisions and calculation definition version used to produce it. Distinguish:
- provider observation time;
- match context, when an observation is match-associated;
- event-level result revision;
- team calculation time and revision.

A post-match EPA observation is temporally associated with a match; it must not be described as wholly caused by that match. Provider models may update asynchronously and may incorporate other information.

Coverage is explicit: complete, partial, unavailable, stale, or failed. Missing data is never silently represented as zero.

## Implementation guidance

The existing provider endpoint ownership already provides the initial split: TeamRuntime acquires Statbotics team/year and team/event resources; EventRuntime acquires Statbotics event match resources. Existing canonical match analytics execute in EventRuntime.

The current TeamEventAnalytics contract still includes match-derived trend, review, and evidence fields and is a transitional shape. It must be narrowed over follow-up implementation so TeamRuntime persists compact final values and provenance rather than detailed match evidence. The corresponding EventRuntime-owned detail remains available through event-scoped analytics. Do not claim that this contract migration is complete until the payloads, writers, readers, and tests have been migrated together.

## Consequences

- TeamRuntime stores compact longitudinal values rather than a second match database.
- EventRuntime's detailed records remain reusable for event dashboards, match investigation, and recalculation.
- Team-level season calculations can be rebuilt from versioned event results without duplicating raw match observations.
- The asymmetry in runtime population is reflected in storage: detailed event data is held by the relatively small event population; compact team history is held by the much larger team population.
- Cross-runtime orchestration remains explicit, bounded, versioned, and off the public snapshot path.
