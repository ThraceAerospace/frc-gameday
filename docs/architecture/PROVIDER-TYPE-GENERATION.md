# Provider type generation policy

All FieldView providers follow the same generated-first type policy.

## Default

- Generate raw provider declarations from the provider's published OpenAPI document.
- Keep machine-generated output in each provider package's `src/generated.ts`.
- Re-export generated declarations from `src/types.ts` so consumers use the generated API surface.
- Keep handwritten aliases limited to stable, convenient names that point directly at generated declarations.
- Do not place FieldView-derived values or normalized domain contracts in provider type files.
- Never hand-edit a generated file. Regeneration must reproduce it from the generator and upstream schema.

## Compatibility exceptions

A handwritten compatibility type is permitted only when the upstream OpenAPI document cannot describe a real response adequately.

- Keep it in a separately named handwritten module such as `src/compatibility.ts`, never in `generated.ts`.
- Export it explicitly through `src/types.ts`; keep the distinction visible to consumers and reviewers.
- Preserve observed provider field names, values, and nullability. Keep the shape narrow and document its evidence and limitations.
- Prefer generated declarations for every field or resource the upstream schema describes adequately.
- Add focused tests for the response shape where it affects runtime behavior.
- Revisit and remove the compatibility type when the upstream specification catches up.

Compatibility declarations are not generated schemas and must not be injected into, merged into, or written to the OpenAPI document used to generate `generated.ts`.

## Current exceptions

- **TBA:** The event-predictions endpoint is still described as an empty record in the OpenAPI document. Its structured year-specific response remains a narrow handwritten compatibility type in `packages/providers/tba/src/types.ts`. Other TBA response aliases point to generated schemas.
- **Statbotics:** The published OpenAPI document currently exposes several resource responses only as generic objects. The generator writes only declarations derived from the upstream document. The observed response shapes FieldView needs are maintained separately in `packages/providers/statbotics/src/compatibility.ts` and re-exported by `src/types.ts`. The compatibility module is never included in generated output.
- **FRC Colors:** Types are generated from the provider's published OpenAPI document. The commonly used team-color type is derived from the generated response type for the single-team endpoint.

## Route ownership

Provider clients are the only owners of upstream route construction. TBA currently derives its runtime route templates from generated OpenAPI operation metadata. Statbotics and FRC Colors keep their small route templates inside their named client methods while their published schemas remain incomplete or do not expose stable operation metadata. Do not create parallel `endpoints.ts` registries or let call sites construct provider URLs. A provider client owns route interpolation, identifier normalization, query serialization, ETag headers, transport, and provider-level observability. When upstream operation metadata becomes adequate, prefer generated route metadata over handwritten templates.

## Ownership boundary

Provider packages describe external payloads and provider operations. The domain normalization layer handles provider differences, validation, and interpretation. FieldView-owned derived values and stable application contracts belong in `packages/domain`, not provider compatibility modules.
