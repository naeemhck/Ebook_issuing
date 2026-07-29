# Digital Lifecycle Guide

[Back to the documentation index](../../README.md)

## Request states

A patron request is created in the authoritative plugin and correlated to its portal shadow by exact `portal_request_id`. A librarian approves or rejects it.

## Loan states

Approval can issue one authoritative active loan. An active loan permits protected reader access and may be renewed, returned by the patron, revoked by staff, or expired by an enabled expiry process.

Automatic expiry is intentionally disabled in the accepted production configuration. Returns and revocations remain explicit lifecycle actions.

## Synchronization recovery

When an approved authoritative request exists but the portal request shadow is missing, the portal reconstructs the shadow from that exact request. Recovery reuses the existing authoritative loan and does not create a duplicate.

Lifecycle events are recorded by the plugin. Native Koha physical-circulation issues remain unchanged by the digital lifecycle.
