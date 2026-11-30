# Production integration and cutover gate

**Target branch:** `fieldview-architecture-migration`  
**Purpose:** final integration validation before merge to `main` and production deployment  
**Resource baseline:** this branch has not been deployed; there is no branch-owned production data or legacy queue state to preserve.

## Objective

Validate the complete FieldView target architecture from a clean Cloudflare Preview baseline. The release is ready only when the application, runtime ownership boundaries, durable provider records, read projections, orchestration, and realtime data flow operate as one system.

This document is a release gate, not permission to deploy production. Merge and production deployment remain separate operator-approved actions.

## Governing contracts

1. EventRuntime and TeamRuntime are the canonical owners of provider endpoint records for their respective scopes.
2. A first-registration initialization Workflow may perform one bounded, idempotent acquisition of the initial provider endpoint resources to reliably hydrate a newly created runtime. It persists provider endpoint records only and is not a recurring provider path.
3. After initial bootstrap, ongoing provider acquisition is performed by the owning runtime in response to explicit refresh commands. The polling coordinator selects targets and dispatches; it does not fetch providers.
4. EventState and TeamState are ephemeral normalized read projections derived from stored provider endpoint reco¶»§q«^