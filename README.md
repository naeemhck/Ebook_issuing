# Koha-integrated eBook portal

React 19, Vite, TypeScript, Express, Prisma, and PostgreSQL portal for Koha 26.05. Node.js 20+ and PostgreSQL 15+ are required. Koha remains the source of truth for patrons, authentication, status, categories, and bibliographic metadata. PostgreSQL stores only portal records and limited issue-time patron snapshots; PDF/EPUB files remain in protected filesystem storage.

## Database setup

Create separate development and test databases and roles with only the permissions they require. Copy `.env.example` to `.env`, set `DATABASE_URL` for development and `TEST_DATABASE_URL` for automated database tests, and set a strong `SESSION_SECRET`. Never point `TEST_DATABASE_URL` at development or production: database integration tests may clear test data.

```text
npm install
npm run prisma:generate
npm run prisma:migrate:dev -- --name initial_portal_database
npm run dev
```

Production deploys should run `npm run prisma:migrate:deploy` after a verified backup. Use `npm run prisma:studio` only from a trusted administrative environment.

The `portal_sessions` table is created by the versioned migration and used by `connect-pg-simple`; sessions therefore survive application restarts. Changing `SESSION_TABLE_NAME` requires a corresponding reviewed migration. Normal runtime fails closed if PostgreSQL is unavailable and never falls back to MemoryStore. MemoryStore exists only for isolated unit tests.

## Legacy JSON migration

Back up PostgreSQL and retain `data-store.json`, then run:

```text
npm run db:import-legacy:dry
npm run db:import-legacy
```

The importer validates rows, ignores legacy configuration/secrets, upserts eBooks by Koha biblio ID, reports invalid/skipped rows, and creates a timestamped source backup before writes. Runtime code never reads or modifies the JSON file.

## Authentication and jobs

Patron and librarian authentication remains Koha-backed. OAuth2 service credentials locate patrons and call Koha's narrowly permissioned `/auth/password/validation` operation; librarian credentials continue to use the configured Basic-auth staff verification adapter. Submitted passwords are never persisted. Successful authentication is held in the PostgreSQL-backed Express session.

When `ISSUE_EXPIRY_JOB_ENABLED=true`, a non-overlapping job expires overdue issues, revokes reader sessions, and records access events at `ISSUE_EXPIRY_JOB_INTERVAL_MS`. Stream validation independently checks issue and reader-session expiry. Multi-instance production will require a distributed scheduler/leader lock.

## Validation and migration checklist

- Verify a current PostgreSQL backup and restore procedure.
- Confirm `DATABASE_URL` and `TEST_DATABASE_URL` name different databases.
- Run `npm run prisma:generate`.
- Review `prisma/migrations/*/migration.sql`, including constraints and partial indexes.
- Run `npm run prisma:migrate:dev -- --name initial_portal_database` locally.
- Run the legacy dry run, review all skipped/error counts, then import.
- Run `npm run lint`, `npm test`, and `npm run build`.
- Test `/api/health` and librarian-only `/api/admin/database/health`.
- Restart the server and verify session/eBook/issue persistence.
- In production, back up first and run `npm run prisma:migrate:deploy`.

## Troubleshooting

- Cannot connect: verify PostgreSQL is running, hostname/port/firewall are correct, and the role can connect to the selected database.
- Migration failure: stop, retain the error, restore if necessary, and inspect migration history; do not manually mark a failed migration successful without reconciliation.
- Session table missing: apply migrations and confirm `SESSION_TABLE_NAME` matches the migrated table.
- Prisma client not generated: run `npm run prisma:generate` after installing dependencies or changing the schema.
- Legacy validation errors: run the dry mode, correct or explicitly exclude invalid source rows, and rerun; rows are never silently discarded.

## Protected PDF storage and reader

PDFs are uploaded as `multipart/form-data` to the librarian-only file endpoint, written first to `PDF_TEMP_ROOT`, checked for `.pdf`, `application/pdf`, nonzero/maximum size and `%PDF-` signature, hashed with SHA-256, then atomically moved under a random UUID key in `PDF_STORAGE_ROOT`. Replacement registers the new file before deleting the previous file. PostgreSQL stores metadata only; both storage roots must be backed up alongside PostgreSQL and must never be served as static directories.

Configure `PDF_STORAGE_ROOT`, `PDF_TEMP_ROOT`, `PDF_MAX_SIZE_BYTES`, `PDF_READER_IDLE_TIMEOUT_MS`, and `PDF_RANGE_MAX_BYTES`. The server creates directories and rejects a permanent root under `src`, `public`, or `dist`. `PDF_WATERMARK_ENABLED` is reserved; watermarking and malware scanning are not implemented.

PDF.js uses its Vite-bundled local worker and loads `/api/reader/:issueId/document` with the portal cookie plus an `Authorization: Bearer` reader token. The token is held only in React memory and only its SHA-256 hash is stored. The protected route supports single HTTP byte ranges, caps each range, sends no-store/nosniff headers, and slides idle expiry at most once per 30 seconds without exceeding issue expiry. Reading progress is restored from PostgreSQL and saved through the ownership-checked progress endpoint.

## My eBooks loan lifecycle

Authenticated patrons can open `/my-ebooks` to view active, expired, returned,
and unavailable digital issues. `GET /api/loans/my` derives state server-side
from the portal issue record and current backing-file validity. An early return
uses `POST /api/loans/:loanId/return`, is idempotent, and immediately revokes
reader sessions. Token, stream, and progress access all re-check the issue owner,
return/expiry state, and eBook validity. See
`docs/MY_EBOOKS_LOAN_LIFECYCLE_MANUAL_VALIDATION.md` for live acceptance steps.

## eBook Administration Dashboard

Authenticated librarians can use `/admin/ebooks` for paginated digital-loan
oversight, safe lifecycle details, audited access revocation, and controlled
restoration. All `/api/admin/loans...` routes reuse the server-side librarian
session and return explicit operational DTOs without content paths, tokens,
credentials, or raw Koha/database objects. Apply the additive Prisma audit-enum
migration before enabling the dashboard in a deployed environment. See
`docs/EBOOK_ADMIN_DASHBOARD_MANUAL_VALIDATION.md` for acceptance steps.

If upload is rejected, check extension, MIME, signature, size limit, and temp-directory permissions. For a blank canvas or worker error, verify the generated `pdf.worker.min.mjs` asset and CSP. For range failures inspect 206/416 headers. Reader-token, issue-expired, or file-missing errors require reopening the active issue after correcting the underlying state.

## Koha-backed eBook content

`PDF_STORAGE_MODE=local` remains the default rollback mode. With `PDF_STORAGE_MODE=koha`, the backend validates the Koha plugin metadata, maintains a metadata-only `Ebook` shadow row, and streams full/HEAD/range responses from Koha through the existing authenticated reader endpoint. OAuth tokens are backend-memory-only, refreshed before expiry, shared across range requests, and retried once after an upstream 401. The browser never receives Koha credentials or a direct Koha content URL.

In Koha mode all portal PDF upload/file-status/storage-admin routes and the librarian inventory controls are unavailable. Librarians manage uploads, category, privacy, permanence, mapping, activation, replacement, and service-account authorization only in Koha. There is no automatic fallback between modes and Koha-mode delivery never reads `PdfStorageService`.

See `docs/KOHA_PORTAL_MANUAL_VALIDATION.md` and `docs/KOHA_PORTAL_ROLLBACK.md` before changing the mode.

## Browser end-to-end tests

Set `TEST_DATABASE_URL` to a separate database whose name clearly contains
`test`. The E2E runner refuses missing, shared, or ambiguously named test
databases, applies pending migrations, reseeds deterministic portal data, and
forces simulated Koha plus isolated local PDF storage.

Install the browser once with `npx playwright install chromium`, then run
`npm run test:e2e` or `npm run test:e2e:headed`. The suite starts and stops its
own server on port 3100. It clears portal records only in the validated test
database.

## Continuous integration

GitHub Actions validates every push, pull request, and manual run with Node.js
20 and PostgreSQL 16. CI uses `npm ci`, migrates only the ephemeral
`portal_ci_test` database, runs lint/type-checking, the unit and integration
suite, two clean Chromium E2E passes, the production build, and
`git diff --check`. The placeholder development URL is deliberately different
from `TEST_DATABASE_URL` so the E2E database guard remains active; no external
Koha or database credentials are used.

Run the same checks locally with `npm ci`, `npm run lint`, `npm test`, two
`npm run test:e2e` passes, `npm run build`, and `git diff --check`. Playwright
traces, screenshots, videos, and the HTML report are uploaded by CI only after
a failure and retained for seven days. Local failure output appears under
`test-results/` and `playwright-report/`.

Hiding download and print controls is not full DRM and cannot prevent screenshots or all copying. PDF.js, local protected storage, and access checks are implemented; object storage, production deployment, malware scanning, EPUB support, and multi-instance scheduling remain later phases. This project is not production-ready.
