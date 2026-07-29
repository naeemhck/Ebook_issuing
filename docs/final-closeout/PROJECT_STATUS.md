# Koha Digital Circulation Project Status

[Back to the documentation index](../../README.md)

## Accepted release

- Portal production code commit: `c9a6a3badf22bb8ae0d0694aaf4348d3472c9b7d`
- Digital Circulation plugin: `v0.4.3`
- Plugin schema stamp: `1:0.4.3`
- Plugin source commit: `9414f48093416f37726f8cf6e793bfaef94f9cae`
- Plugin tag: `v0.4.3`
- EbookContent plugin: `v0.1.2`

## Operational status

Requests, loans, protected reader access, returns, renewals, and staff revocations are implemented. Request approval and rejection synchronize through the authoritative plugin lifecycle. Automatic expiry is intentionally disabled.

The portal uses exact `portal_request_id` correlation and can reconstruct a missing approved request shadow without creating a duplicate authoritative loan. Native Koha physical circulation remains isolated from digital circulation.

The release includes 10 managed Koha Saved Reports and deterministic startup-environment loading. The final portal corrections required no Prisma migration.
