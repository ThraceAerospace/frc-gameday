# Provider API URL configuration

## Policy

Every runtime provider's API base URL is explicit deployment configuration. Provider clients must never select, infer, or silently fall back to a hardcoded host.

The required environment variables are:

| Provider | Required variable | Base URL shape |
| --- | --- | --- |
| The Blue Alliance (TBA) | `TBA_API_BASE_URL` | Complete API root, including `/api/v3` |
| Statbotics | `STATBOTICS_API_BASE_URL` | Origin only; the client appends `/v3` |
| FRC Colors | `FRC_COLORS_API_BASE_URL` | API root, including `/v1` |

The Worker environment type declares these values as required. Each provider client independently validates its supplied URL and throws a provider-specific configuration error if the value is missing, blank, malformed, or uses a scheme other than HTTP or HTTPS. Credentials, query strings, and fragments are not accepted in a base URL.

Configuration is validated when the provider client is constructed. That happens before a request can be issued, so a missing or invalid value cannot silently redirect traffic to another host or produce an outbound request.

## Deployment configuration

Set all three variables in every runtime environment:

- Production: top-level `[vars]` in `workers/fieldview/wrangler.toml`.
- Workers Preview: `[previews.vars]` in the same file. Preview must not inherit assumptions from Production.
- Local Wrangler: `workers/fieldview/.dev.vars`, copied from `.dev.vars.example`.

The checked-in example and Wrangler configuration intentionally contain explicit values. Do not add client-side defaults to compensate for missing deployment configuration. A new provider must add its required environment variable to the runtime contract, each applicable deployment configuration, its provider client validation, and client tests before it is used.

## Provider ownership

Only the provider package owns URL construction and HTTP requests. Runtime callers pass provider-relative endpoint paths to the corresponding provider client; they must not build provider URLs or call `fetch` against provider hosts directly.

A provider base URL is operational configuration, not a fallback policy. If an environment is missing one, correct that environment's configuration rather than changing application code to choose a default host.

## Type-generation sources

OpenAPI documents used by type-generation scripts are build-time schema inputs, not runtime provider base URLs. They must remain clearly separated from runtime client configuration and must not be used to select a runtime API host.
