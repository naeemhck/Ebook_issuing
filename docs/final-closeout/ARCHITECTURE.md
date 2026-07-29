# Architecture

[Back to the documentation index](../../README.md)

The Student Portal presents catalogue, request, loan, protected reader, return, and renewal workflows. The Digital Circulation plugin is authoritative for digital requests, loans, and lifecycle events. The EbookContent plugin `v0.1.2` supplies protected-content integration.

## Data flow

1. The portal submits a request using an authorized service identity.
2. The plugin records the authoritative request.
3. A librarian approves or rejects the request in Koha.
4. Approval can issue an authoritative digital loan.
5. The portal synchronizes a local shadow by exact `portal_request_id`.
6. Subsequent reader, return, renewal, and revocation decisions use authoritative plugin state.

If an approved request shadow is missing, the portal reconstructs it from the exact authoritative request. Recovery does not create a second authoritative loan.

Koha catalogue and item-type data classify titles. Plugin tables provide the digital lifecycle. Native Koha `issues` are not used as the digital-loan source.
