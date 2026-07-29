# Operations Runbook

[Back to the documentation index](../../README.md)

## Routine checks

Confirm the Student Portal health endpoint reports healthy service, database connectivity, and the expected protected-content storage mode. Verify one production portal service tree, its expected listeners, and the approved feature-flag matrix.

The normal production configuration enables requests, loans, protected reader access, returns, and renewals. Automatic expiry remains disabled unless separately authorized and validated.

## Incident triage

For missing actions or stale catalogue state:

1. Confirm the Student Portal loaded the intended production environment.
2. Confirm the relevant feature is enabled in both the Student Portal and Digital Circulation plugin.
3. Check the authoritative plugin request or loan through normal read paths.
4. Match requests by exact `portal_request_id`.
5. Restart only the Student Portal service if configuration loading is the verified cause.

Do not use native Koha issues as digital-loan evidence. Do not repair shadows with direct database writes. Preserve logs and backups privately.

## Common symptoms

| Symptom | Safe check |
| --- | --- |
| Database connection failure | Confirm PostgreSQL availability and the configured host, port, role, and database without publishing the connection value. |
| Missing request correlation | Confirm that the authoritative request and portal shadow share the exact `portal_request_id`. |
| Title or content mismatch | Confirm the Koha biblio ID and the current private, permanent, active `EBOOK_PDF` mapping. |
| Koha authentication failure | Verify the service account, allowlist, API base, and OAuth configuration without logging credentials or tokens. |
| Action unavailable | Confirm the corresponding feature is enabled in both the Student Portal and Digital Circulation plugin. |
| Login succeeds but protected content fails | Check service authentication separately from the patron session, then verify authoritative loan eligibility and EbookContent availability. |

After correcting configuration, restart only the Student Portal service when a restart is actually required. Reopen **My eBooks** to obtain a fresh protected-reader authorization; never reuse or disclose reader tokens.
