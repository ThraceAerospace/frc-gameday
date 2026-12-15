# Provider API URL configuration

Every runtime provider API base URL is explicit deployment configuration. Provider clients must never select, infer, or silently fall back to a hardcoded host.

| Provider | Required variable | Base URL shape |
| --- | --- | --- |
| The Blue Alliance | `TBA_API_BASE_URL` | Complete API root, including `/api/v3` |
| Statbotics | `STATBOTICS_API_BASE_URL` | Origin only; the client appends `/v3` |
| FRC Colors | `FRC_COLORS_API_BASE_URL` | API root, including `/v1` |

The Worker environment contract requires all three variables. Provider clients independently reject missing, blank, malformed, non-HTTP(S), credential-bearing, query-bearing, or fragment-bearing URLs during construction. This occurs before an outbound request can be issued.

Set the variables in every deployment environment:
- Production: `[vars]` in `workers/fieldview/wrangler.toml`.
- Preview: `[previews.vars]` in the same file; Preview must not assume Production variables are inherited.
- Local Wrangler: `workers/fieldview/.dev.vars`, copied from `.dev.vars.example`.

The checked-in Wrangler values and local example document explicit configuration. Never add client-side defaults to compensate for missing deployment configuration. When adding a provider, add its required environment variable to the runtime contract, all deployment configurations, provider client validation, and tests.

Only the provider package owns URL construction and HTTP requests. Runtime callers pass provider-relative operations to provider clients and must not construct provider URLs or call `fetch` against provider hosts directly.

The Statbotics OpenAPI document URL is a separate build-time schema-generation input. It is configured in `packages/providers/statbotics/scripts/generate-types.mjs` and currently points to `https://api-statbotics.popcornpenguins.com/openapi.json`. It does not choose the runtime Statbotics host.
