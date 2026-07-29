# Project Acceptance

[Back to the documentation index](../../README.md)

## Accepted capabilities

- Patron request submission with librarian approval or rejection
- Authoritative digital-loan issue, reader access, return, renewal, and revocation
- Exact `portal_request_id` request correlation
- Recovery of a missing approved portal request shadow
- Recovery without duplicating the authoritative loan
- Ten managed Koha Saved Reports
- Deterministic production environment loading
- Isolation from native Koha physical-circulation issues

## Accepted configuration

Requests, loans, reader, returns, and renewals are enabled. Automatic expiry is intentionally disabled. The accepted plugin is `v0.4.3` with schema stamp `1:0.4.3`; EbookContent is `v0.1.2`.

## Validation evidence

- Focused request and synchronization tests: 80 passed
- Full isolated portal suite: passed with zero failures
- End-to-end tests: two passes, each with 16 passed and 0 failed
- Production build: passed
- Existing Prisma migrations: 10
- New migrations: 0
- Live renewal: confirmed

Acceptance applies to the verified configuration and documented operating boundaries.
