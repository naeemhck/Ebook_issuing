# Digital Circulation v0.4.3 Release Notes

[Back to the documentation index](../../README.md)

## Release identifiers

- Plugin version and tag: `v0.4.3`
- Plugin schema stamp: `1:0.4.3`
- Plugin source commit: `9414f48093416f37726f8cf6e793bfaef94f9cae`
- Accepted portal code baseline: `c9a6a3badf22bb8ae0d0694aaf4348d3472c9b7d`
- EbookContent: `v0.1.2`

## Highlights

- Authoritative request approval and rejection
- Digital-loan issue, protected reader, return, renewal, and staff revocation
- Exact `portal_request_id` correlation
- Missing approved request-shadow reconstruction without duplicate loan creation
- Ten managed Koha Saved Reports
- Deterministic production environment loading
- Native Koha physical-circulation isolation

Requests, loans, reader, returns, and renewals are enabled. Automatic expiry is intentionally disabled.

## Verification

The release passed 80 focused request/synchronization tests, the full isolated suite with zero failures, two end-to-end passes of 16 passed and 0 failed each, and the production build. The project retains 10 existing Prisma migrations; the final portal corrections added none. Live renewal was confirmed.
