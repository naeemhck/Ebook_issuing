# Administrator Guide

[Back to the documentation index](../../README.md)

The administrator maintains the Student Portal, the Digital Circulation plugin, and the EbookContent plugin. The accepted versions are Digital Circulation plugin `v0.4.3` at schema stamp `1:0.4.3` and EbookContent plugin `v0.1.2`.

## Prerequisites

- Node.js 20 or later
- PostgreSQL 15 or later
- A separate test database whose name clearly identifies it as a test database
- Backend-only Koha service credentials transferred through an approved secure channel
- A private, permanent, active `EBOOK_PDF` mapping for each protected title

## Configuration

- Copy `.env.example` to `.env`, replace all placeholders, and never commit the resulting file.
- Keep `DATABASE_URL` and `TEST_DATABASE_URL` distinct. Automated tests must never target development or production.
- Set `PDF_STORAGE_MODE` to `koha`; there is no local protected-content fallback.
- Keep Koha credentials, `SESSION_SECRET`, database URLs, and test patron credentials server-side.
- Enable portal requests for the approved service account.
- Enable digital loans and protected reader access.
- Enable patron returns and renewals.
- Enable staff revocation.
- Keep automatic expiry disabled in the accepted configuration.
- Set renewal duration and maximum renewals according to library policy.

After configuration changes, save once and verify that the authenticated configuration page shows the persisted values. Use normal plugin interfaces for lifecycle work. Do not edit authoritative lifecycle rows directly.

Managed reports appear in Koha Saved Reports under the Digital Circulation organization. Their lifecycle data comes from plugin tables, with catalogue item type used only to classify titles.

For a fresh checkout, follow the sanitized commands in the [root README](../../README.md), then validate the build before any deployment. Use [Deployment and Rollback](DEPLOYMENT_AND_ROLLBACK.md) for production controls and the [Operations Runbook](OPERATIONS_RUNBOOK.md) for routine checks and incident triage.
