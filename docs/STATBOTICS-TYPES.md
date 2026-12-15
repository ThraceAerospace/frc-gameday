# Statbotics API typing

## Purpose and confidence

Statbotics' published OpenAPI document is incomplete for several response payloads consumed by FieldView. The package therefore exposes two deliberately separate type sources:

- `src/generated.ts`: machine-generated declarations derived only from the fetched upstream OpenAPI document.
- `src/compatibility.ts`: handwritten, narrow compatibility interfaces for response shapes that the upstream document does not describe adequately.

`src/types.ts` re-exports both sources and provides stable provider-facing aliases. The compatibility declarations are not upstream guarantees and are not runtime validation.

The upstream OpenAPI document is fetched from:

`https://api-statbotics.popcornpenguins.com/openapi.json`

The generator is:

`packages/providers/statbotics/scripts/generate-types.mjs`

Run it from the repository root:

```bash
npm run generate:statbotics-types
```

## Generation contract

The generator:

1. Fetches the configured upstream OpenAPI document (`STATBOTICS_OPENAPI_URL` may override the URL for controlled testing).
2. Validates that the document contains an OpenAPI paths object.
3. Passes the unmodified upstream document to `openapi-typescript`.
4. Writes the resulting declarations to `src/generated.ts`.

It does not inject FieldView schemas, patch endpoint responses, or merge handwritten compatibility properties into the upstream document. Do not hand-edit `generated.ts`; regenerate it instead.

If the upstream endpoint is temporarily unavailable, the generator may retain an existing generated file only when that file is already a clean upstream-generated snapshot. A polluted snapshot containing FieldView compatibility declarations is rejected rather than preserved.

## Compatibility ownership

The current observed response shapes required by FieldView live in `src/compatibility.ts`. Keep these types:

- narrow to the response fields consumed by the provider/domain boundary;
- separate from generated declarations;
- explicit about optional and nullable values;
- covered by client/normalization tests where their shape affects behavior.

When Statbotics publishes adequate schemas, prefer the generated declarations and remove the corresponding compatibility interfaces. Do not silently widen compatibility types to describe undocumented API possibilities.

## Important limitations

- Generated TypeScript types are compile-time declarations, not runtime validation.
- Generic upstream response declarations remain generic; the compatibility module does not change what the provider documents.
- EPA breakdowns may contain game-year-specific keys. A string-keyed representation is a compatibility boundary, not a complete enumeration of future keys.
- Runtime provider selection is independent of the OpenAPI source. The provider client's configured base URL determines which host receives requests; inspect that configuration separately when evaluating provider authority.

## Provider ownership

Statbotics schemas, compatibility declarations, client operations, and generation tooling belong in `packages/providers/statbotics/`. Provider types must not leak into public FieldView domain contracts or WebSocket messages. Normalize them into provider-independent types in `packages/domain`.
