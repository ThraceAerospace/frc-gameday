# TBA API typing

The Blue Alliance OpenAPI document is the source of truth for raw TBA API types.

## Generate

From the repository root:

```bash
npm install
npm run generate:tba-types
```

The command fetches the current TBA OpenAPI document and writes:

```
packages/providers/tba/src/generated.ts
```

The generated file is machine-produced. **Do not hand-edit it.**

## Public provider types

`packages/providers/tba/src/types.ts` re-exports the complete generated type surface and provides short aliases for commonly used TBA schemas.

Generated declarations are always preferred. Do not duplicate generated response types or add manual season-specific extensions when the upstream schema already describes those fields.

The only current handwritten response compatibility type is the event-predictions payload: TBA's OpenAPI document still models that endpoint as an empty record, despite the live endpoint returning a structured, year-specific response. Keep that exception narrow and remove it when upstream publishes an adequate schema.

FieldView-specific aggregates, derived values, and normalized contracts belong in the domain layer, not in this provider type facade.

## Workflow

After changing the TBA schema dependency or when TBA publishes schema changes:

```bash
npm run generate:tba-types
npm run lint
npm run build
```

The repository's `predev` and `prebuild` hooks also regenerate provider types automatically.
