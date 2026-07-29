# Operations Runbook

## Routine checks

Confirm the portal health endpoint reports healthy service, database connectivity, and the expected protected-content storage mode. Verify one production portal service tree, its expected listeners, and the approved feature-flag matrix.

The normal production configuration enables requests, loans, reader access, returns, and renewals. Automatic expiry remains disabled unless separately authorized and validated.

## Incident triage

For missing actions or stale catalogue state:

1. Confirm the portal loaded the intended production environment.
2. Confirm the relevant feature is enabled in both portal and plugin configuration.
3. Check the authoritative plugin request or loan through normal read paths.
4. Match requests by exact `portal_request_id`.
5. Restart only the portal service if configuration loading is the verified cause.

Do not use native Koha issues as digital-loan evidence. Do not repair shadows with direct database writes. Preserve logs and backups privately.
