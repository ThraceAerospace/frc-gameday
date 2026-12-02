# Provider type generation policy

All FieldView providers follow the same generated-first type policy.

## Default

- Generate raw provider types from the provider's published OpenAPI document.
- Keep the generated output in the provider package's `src/generated.ts`.
- Re-export the generated declarations from `src/types.ts` so consumers can use the generated API surface without maintaining parallel copies.
- Keep handwritten aliases limited to stable, convenient names that point directly at generated declarations.
- Do not put FieldView-derived values or normalized domain contracts in provider type files.

## Exceptions

A handwritten compatibility schema is permitted only when the upstream OpenAPI document cannot describe a real response adequately. It must:

1. Be as narrow as possible.
2. Preserve the provider's field names, values, and nullability.
3. Be applied during generation, not by editing `generated.ts`.
4. Prefer upstream definitions whenever they exist, filling only missing schema information.
5. Be documented and covered by tests where the shape affects runtime behavior.
6. Be removed when the upstream specification catches up.

## Current exceptions

- **TBA:** The event-predictions endpoint is still described as an empty record in the OpenAPI document. Its structured year-specific payload therefore remains a narrow handwritten compatibility type in `packages/providers/tba/src/types.ts`. Other TBA response aliases point directly to generated schemas.
- **Statbotics:** The published OpenAPI document does not currently describe several resource response bodies with useful schemas. The Statbotics generator supplies fallback schema definitions and merges only missing information into the upstream document before generating TypeScript. Existing upstream definitions take precedence.
- **FRC Colors:** Types are generated from the provider's published OpenAPI document. The commonly used team-color type is derived from the generated response type for the single-team endpoint.

## Ownership boundary

Provider packages describe external payloads. The domain normalization layer handles provider differences, validation, and interpretation. FieldView-owned derived values and stable application contracts belong in the domain package.
