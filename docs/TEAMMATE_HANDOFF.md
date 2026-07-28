# Teammate Handoff — Koha eBook Portal

Professional continuation guide for a developer cloning this repository on a fresh Windows computer. This document is sufficient without private conversation history.

Verified checkpoint commit (update after each handoff commit): see `git rev-parse --short HEAD` on branch `feature/koha-backed-request-orchestration`.

### Current Phase 4A completion checkpoint

| Item | Value |
|------|-------|
| Portal branch | `feature/koha-backed-request-orchestration` |
| Portal commit (pre-docs checkpoint baseline) | `bdae6a9aa2c41a49bf0a98b3c5e450dd6d0cfcad` |
| Digital Circulation commit | `fde23f147b14410797c989d27f6e17409492d0e1` |
| EbookContent commit | `c1bc82b414bb78d5d5a4a4b690abe2f755c05eae` |
| Phase 4A live reader status | **complete** (`PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT_LOCAL_LIVE_VERIFIED`) |
| `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED` | `false` (default; restored after live verify) |
| `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED` | `false` |
| `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED` | `true` (local controlled) |
| `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED` | `false` (Phase 4B implemented; not live-verified) |
| `PDF_STORAGE_MODE` | `koha` |
| Request ↔ shadow correlation | complete |
| PDF.js navigation | live verified |
| Progress persistence / restore | live verified |
| Phase 4B patron return | **implemented in source, disabled, not live-verified** |

---

## Repository

| Item | Value |
|------|-------|
| GitHub URL | https://github.com/naeemhck/Ebook_issuing |
| Active branch | `feature/koha-backed-request-orchestration` |
| Package name | `react-example` (private) |
| Package version | `0.0.0` |
| Node version used | `v24.18.0` (CI also validates Node 20+) |
| npm version used | `11.16.0` |
| Prisma / `@prisma/client` | `6.19.3` (package.json allows `^6.16.0`) |
| PostgreSQL requirement | PostgreSQL 15+ (local controlled target used 17; CI uses 16) |

Confirm branch and commit after clone:

```powershell
git branch --show-current
git rev-parse --short HEAD
git log -1 --oneline
```

---

## Related repositories

| Resource | Location |
|----------|----------|
| Plugin repository | https://github.com/naeemhck/Koha_Digital_Circulation_Plugin |
| Plugin branch | `feature/phase2c-loan-issuance-foundation` |
| Plugin release | [v0.2.0-rc7](https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/releases/tag/v0.2.0-rc7) |
| Plugin version | `0.2.0` |
| EbookContent dependency | `0.1.2` |
| Plugin teammate handoff | `docs/TEAMMATE_HANDOFF.md` in the plugin repository |
| Plugin draft PR | https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/pull/1 |
| Portal draft PR | https://github.com/naeemhck/Ebook_issuing/pull/1 |

RC7 is the required Digital Circulation plugin KPZ for controlled live work with this portal checkpoint.

---

## Architecture

- **React frontend** (Vite, TypeScript): same-origin portal UI only; never talks to Koha APIs directly.
- **Node/Express backend**: session auth, Koha OAuth client-credentials, catalogue search, request orchestration, loan sync, PDF proxy.
- **PostgreSQL local shadow/read model**: eBook mappings, access requests, issue shadows, sessions, progress, audit events. Not the authority for plugin loans.
- **Koha OAuth server-to-server**: backend-only client credentials; token cache with refresh-once on upstream 401.
- **HTTP-only portal session**: Express session stored in PostgreSQL (`portal_sessions`); browser cookie only.
- **Koha catalogue search**: biblios search through the backend service account.
- **Protected PDF proxy**: EbookContent metadata/content streamed through portal reader routes after authorization.
- **PDF.js reader**: Vite-bundled worker; loads `/api/reader/:issueId/document` with session cookie plus in-memory reader bearer token. Document identity is `(issueId, token)`; Next/Previous update local page + progress via `onPageChange` and must not call `getDocument` again. `initialPage` is a per-document seed (restored progress on open), not a live reload trigger.
- **Request orchestration**: portal creates `EbookAccessRequest`, then calls plugin `POST /requests` with `portal_request_id = EbookAccessRequest.id`.
- **Authoritative plugin loan synchronization**: when enabled, My Loans syncs from plugin `GET /patrons/{patron_id}/loans` into `KOHA_PLUGIN` shadows and links `EbookAccessRequest.issueId` to that shadow (null → repair; conflict → fail closed). Local request status is not rewritten by sync.
- **Digital Circulation timestamps**: naive plugin timestamps are normalized to UTC at `KohaDigitalCirculationClient` (`digitalCirculationTimestamps.ts`); host timezone must not alter instants.
- **Authoritative reader entitlement (Phase 4A)**: when `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=true`, KOHA_PLUGIN reader access requires fresh plugin loan-read verification and an opaque server-side entitlement proof. Default remains `false`.
- **Authoritative patron return (Phase 4B)**: when `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=true`, KOHA_PLUGIN My eBooks return calls the plugin return endpoint server-side, syncs the RETURNED shadow, and invalidates ReaderSessions. Default remains `false`. Not live-verified yet.

---

## Trust boundaries

| Rule | Detail |
|------|--------|
| Browser never calls Koha | All Koha HTTP is server-side. |
| Browser never receives OAuth credentials | Client ID/secret and access tokens stay in backend memory. |
| Trusted `kohaPatronId` | Taken only from the authenticated portal session (`SafePatronUser`). |
| Request correlation | `EbookAccessRequest.id` **equals** plugin `portal_request_id` (UUID). |
| Biblio match | `Ebook.kohaBiblioId` must match the plugin loan `biblio_id`. |
| Loan identity | `pluginLoanId` is the unique authoritative loan identity for shadows. |
| KOHA_PLUGIN semantics | Display/reconciliation until Phase 4A entitlement verifies fresh authoritative ACTIVE access. |
| Public denial | HTTP `403` / `LOAN_ACCESS_DENIED` |
| Internal diagnostic | `AUTHORITATIVE_ACCESS_NOT_ENABLED` when reader flag is false (never exposed to the browser) |
| Reader flag | `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED` default `false`; independent of loans sync |

---

## Implemented phases

- Secure patron and librarian authentication (Koha-backed)
- Koha catalogue search and eBook mapping UI
- Librarian administration UI
- My Loans hardening (LOCAL lifecycle)
- Request creation orchestration with plugin correlation
- Phase 3B schema and authority model (`LOCAL` / `KOHA_PLUGIN`)
- `RENEWAL_PENDING` status support
- Reader-access isolation for plugin shadows
- Backend-only patron-loan retrieval (`listPatronDigitalLoans`)
- Strict upstream Zod validation
- Bounded pagination (`per_page=100`, page cap 50)
- Transactional synchronization
- Idempotent plugin-shadow reconciliation by `pluginLoanId`
- Feature-flagged My Loans integration (`DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED`, default `false`)
- Phase 4A authoritative protected-reader entitlement — implemented and locally live-verified; flag remains default `false` — see `docs/PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT.md`
- Phase 4B authoritative patron return — implemented behind `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED` (default `false`); **not** live-verified — see `docs/PHASE4B_AUTHORITATIVE_PATRON_RETURN.md`

Not implemented yet: renew / revoke submission, expiry write-back, production portal service architecture. Next step after Phase 4B code: checkpoint / deploy-controlled live return verification. Reader entitlement and returns remain **not** production-enabled.

---

## Prisma schema

Relevant models (names only; no secrets):

### `Ebook`

Portal mapping for a Koha biblio (`kohaBiblioId` unique). Metadata cache fields only; PDFs remain in Koha/EbookContent.

### `EbookAccessRequest`

Portal request UUID (`id`) is the correlation key sent to the plugin as `portal_request_id`. Stores patron snapshots, ebook link, approval/rejection timestamps, optional linked `issueId`.

### `EbookIssue`

| Field | Notes |
|-------|-------|
| `authority` | `LOCAL` (portal-authored) or `KOHA_PLUGIN` (plugin shadow) |
| `pluginLoanId` | Unique plugin `loan_id`; required for KOHA_PLUGIN; null for LOCAL |
| `pluginRequestId` | Plugin `request_id` when known |
| `rowVersion` | Plugin `row_version` for idempotent sync |
| `expiresAt` | Contractual due date (`due_at`) |
| `expiredAt` | Lifecycle expiry instant (`expired_at`); distinct from due date |
| `renewalCount` | Plugin/local renewal count |
| Lifecycle timestamps | `issuedAt`, `returnedAt`, `revokedAt`, `createdAt`, `updatedAt` |
| `status` | `ACTIVE`, `RENEWAL_PENDING`, `EXPIRED`, `RETURNED`, `REVOKED` |

**LOCAL:** portal-authored loans; may grant reader access under existing rules when valid.
**KOHA_PLUGIN:** authoritative shadows; My Loans may display them when sync is enabled; `can_read` stays `false`.

### Migration

`prisma/migrations/20260725120000_add_plugin_loan_shadow_fields`

- Additive only
- Introduces `IssueAuthority`, `RENEWAL_PENDING`, shadow columns, unique `plugin_loan_id`
- CHECK constraint: LOCAL ⇒ null plugin loan id; KOHA_PLUGIN ⇒ non-null plugin loan id
- Backfills existing rows as `LOCAL`

Apply with the repository Prisma migrate commands below. Do not invent alternate SQL.

---

## Feature flags

| Name | Default | Purpose |
|------|---------|---------|
| `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED` | `false` | Enables portal → plugin request creation orchestration |
| `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED` | `false` | Enables authoritative My Loans sync from plugin loan-read API |
| `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED` | `false` | Enables authoritative reader entitlement for KOHA_PLUGIN |
| `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED` | `false` | Enables authoritative patron return for KOHA_PLUGIN |
| `KOHA_USE_SIMULATED` | `false` | Simulated Koha for isolated tests; keep `false` for live Koha work |
| `ISSUE_EXPIRY_JOB_ENABLED` | `true` | Local expiry job for **LOCAL** issues only |
| `PDF_WATERMARK_ENABLED` | `false` | Optional watermark behavior |
| `TRUST_PROXY` | `false` | Reverse-proxy trust for production-style deploys |

Flags are parsed only through server `loadConfig` (`true` / `false` strings). They are not exposed as `VITE_*` browser env vars.

Related path configuration (relative to `KOHA_API_URL`):

- `KOHA_DIGITAL_CIRCULATION_REQUEST_PATH`
- `KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH` (must include `{patronId}`)
- `KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH` (must include `{loanId}`)

---

## Environment variables

Copy `.env.example` to `.env` and replace placeholders. Never commit `.env`.

| Variable | Required | Purpose | Example placeholder | Server-only |
|----------|----------|---------|---------------------|-------------|
| `NODE_ENV` | yes | Runtime mode | `development` | yes |
| `PORT` | optional | HTTP listen port | `3000` | yes |
| `DATABASE_URL` | yes | Dev PostgreSQL URL | `postgresql://replace-with-db-user:replace-with-local-value@localhost:5432/koha_ebook_portal` | yes |
| `TEST_DATABASE_URL` | for tests/E2E | Isolated test DB (name must contain `test`) | `postgresql://replace-with-db-user:replace-with-local-value@localhost:5432/koha_ebook_portal_test` | yes |
| `DATABASE_POOL_MAX` | optional | Pool size | `10` | yes |
| `DATABASE_SSL` | optional | SSL for DB | `false` | yes |
| `KOHA_API_URL` | yes | Koha REST base including `/api/v1` | `http://replace-with-koha-host:8080/api/v1` | yes |
| `KOHA_CLIENT_ID` | yes* | OAuth client id | `replace-with-backend-oauth-client-id` | yes |
| `KOHA_CLIENT_SECRET` | yes* | OAuth client secret | `replace-with-backend-oauth-client-secret` | yes |
| `KOHA_OAUTH_TOKEN_PATH` | optional | Token path | `/oauth/token` | yes |
| `SESSION_SECRET` | yes | Session signing (≥16 chars) | `replace-with-at-least-16-random-characters` | yes |
| `SESSION_COOKIE_NAME` | optional | Cookie name | `ebook_portal_session` | yes |
| `SESSION_TABLE_NAME` | optional | PG session table | `portal_sessions` | yes |
| `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED` | optional | Request orchestration flag | `false` | yes |
| `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED` | optional | Loan sync flag | `false` | yes |
| `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED` | optional | Reader entitlement flag | `false` | yes |
| `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED` | optional | Patron return flag | `false` | yes |
| `KOHA_DIGITAL_CIRCULATION_REQUEST_PATH` | optional | Plugin request path | `/contrib/jzl-digital-circulation/requests` | yes |
| `KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH` | optional | Plugin patron loans path | `/contrib/jzl-digital-circulation/patrons/{patronId}/loans` | yes |
| `KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH` | optional | Plugin loan return path | `/contrib/jzl-digital-circulation/loans/{loanId}/return` | yes |
| `PDF_STORAGE_MODE` | yes | Must be `koha` | `koha` | yes |
| `PDF_READER_IDLE_TIMEOUT_MS` | optional | Reader idle timeout | `300000` | yes |
| `KOHA_EBOOK_METADATA_PATH` | optional | EbookContent metadata | `/contrib/ebookcontent/ebooks/{biblioId}/metadata` | yes |
| `KOHA_EBOOK_CONTENT_PATH` | optional | EbookContent content | `/contrib/ebookcontent/ebooks/{biblioId}/content` | yes |
| `KOHA_ALLOWED_UPLOAD_CATEGORY` | optional | Allowed upload category | `EBOOK_PDF` | yes |
| `KOHA_FILE_REQUEST_TIMEOUT_MS` | optional | Upstream file timeout | `30000` | yes |
| `KOHA_PATRON_VERIFY_PATH` | optional | Password validation path | `/auth/password/validation` | yes |
| `KOHA_ADMIN_VERIFY_PATH` | optional | Staff verify adapter path | `/patrons?_per_page=1` | yes |
| `ISSUE_EXPIRY_JOB_ENABLED` | optional | Local expiry job | `true` | yes |
| `ISSUE_EXPIRY_JOB_INTERVAL_MS` | optional | Job interval | `60000` | yes |

\*Required when `KOHA_USE_SIMULATED=false`.

Optional local probe helpers (never commit values): `KOHA_TEST_PATRON_IDENTIFIER`, `KOHA_TEST_PATRON_PASSWORD`.

---

## Fresh-computer setup

PostgreSQL must already be listening on the configured host/port before Prisma migrate, Vitest DB tests, or E2E can succeed.

### 1. Confirm Node

```powershell
node -v
npm -v
```

Use Node 20+ (checkpoint validated on Node 24.18.0).

### 2–3. Clone and checkout

```powershell
git clone https://github.com/naeemhck/Ebook_issuing.git
cd Ebook_issuing
git checkout feature/koha-backed-request-orchestration
git pull
git rev-parse --short HEAD
```

### 4. Install dependencies

```powershell
npm.cmd ci
```

### 5. Create `.env`

```powershell
Copy-Item .env.example .env
```

Edit `.env` and replace every `replace-with-*` placeholder. Keep `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false` until the controlled live verification step. Ensure `TEST_DATABASE_URL` names a different database that clearly contains `test`.

### 6–7. PostgreSQL databases

Start or confirm the local PostgreSQL service (example service name on Windows installs):

```powershell
Get-Service *postgres*
```

Create development and test databases (adjust role/password to your local install):

```powershell
psql -U postgres -c "CREATE DATABASE koha_ebook_portal;"
psql -U postgres -c "CREATE DATABASE koha_ebook_portal_test;"
```

### 8–9. Prisma migrate and generate

```powershell
npx prisma format
npx prisma validate
npx prisma generate
npx prisma migrate deploy
npx prisma migrate status
```

For interactive local iteration the repository also exposes `npm run prisma:migrate:dev`. Prefer `migrate deploy` on a fresh machine when applying committed migrations only.

### 10–12. Lint, build, unit/integration tests

```powershell
npm.cmd run lint
npm.cmd run build
```

For the full unit/integration suite with database-gated tests enabled (matching CI), temporarily point both URL variables at the **test** database only for that shell, then run Vitest. Do not leave development `DATABASE_URL` permanently equal to the test database.

```powershell
# Example pattern only — use your local TEST_DATABASE_URL value from .env
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm.cmd test
```

If `DATABASE_URL` and `TEST_DATABASE_URL` differ, Vitest still runs but database-gated cases are skipped (`it.skipIf`).

### 13. E2E (twice)

Install Chromium once if needed:

```powershell
npx playwright install chromium
```

```powershell
npm.cmd run test:e2e
npm.cmd run test:e2e
```

The E2E runner starts its own server on port **3100**, uses `TEST_DATABASE_URL`, and must return to the shell with no leftover Node/Vite/Playwright servers.

### 14. Start the development portal

```powershell
npm.cmd run dev
```

Default listen port is `PORT` from `.env` (example `3000`).

---

## Test baseline

These are **verified checkpoint results** on the controlled Windows + PostgreSQL environment at the Phase 3B foundation (`84881d3` and this handoff commit). A fresh clone must re-run the suite after configuring PostgreSQL and `.env`.

| Check | Verified checkpoint result |
|-------|----------------------------|
| Lint (`tsc --noEmit`) | PASS |
| Build | PASS |
| Unit/integration (`vitest run`) | **387 passed** when `DATABASE_URL` equals `TEST_DATABASE_URL` (CI-style) |
| E2E run 1 | **10/10** |
| E2E run 2 | **10/10** |
| Prisma migrate status | Up to date |
| Skipped DB tests | None at the verified checkpoint (CI-style env); skipped if URLs differ |

---

## Current data limitation

Database rows are **not** stored in GitHub. A fresh environment must create, through supported application and Koha workflows only:

- eBook mappings (`Ebook` rows for Koha biblios)
- portal patron sessions (login)
- `EbookAccessRequest` correlations
- plugin loans (approve + issue in Koha staff UI)

Do **not** insert business records with SQL.

---

## Exact controlled continuation workflow

1. Ensure an `Ebook` mapped to Koha biblio **1** exists through the supported librarian/mapping workflow.
2. Start the portal with `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false` (and enable request orchestration only when intentionally testing request creation).
3. Log in as the controlled patron mapped to Koha patron **50**.
4. Submit a **new** digital-access request through the portal UI/API.
5. Verify the local `EbookAccessRequest.id` UUID equals the plugin `portal_request_id`.
6. Approve the request in the Koha staff Digital Circulation UI.
7. Issue the loan in the Koha staff UI.
8. Set `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=true` and restart the portal.
9. Open My Loans (`GET /api/loans/my` / UI).
10. Verify exactly one `KOHA_PLUGIN` shadow appears for the new loan.
11. Verify `can_read=false`.
12. Verify reader token and PDF routes remain denied (`403 LOAN_ACCESS_DENIED`).
13. Repeat My Loans / sync and verify idempotency (no duplicate shadows; stable local UUID).

---

## Known live-data blocker

On the earlier local database used during foundation verification:

- `EbookAccessRequest` count was **0**
- `EbookIssue` count was **0**
- No correlation row existed for the historical plugin request **7** / portal UUID from RC7 live work

Therefore live sync could not be completed against that empty portal database. Plugin request **7** must **not** be reconstructed manually in SQL. Create a fresh request through the supported portal workflow instead.

---

## Known limitations

- Phase 4A reader entitlement is implemented and locally live-verified, but remains **disabled by default** (`DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=false`)
- Phase 4B authoritative patron return is implemented but **not live-verified**; remains **disabled by default** (`DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=false`)
- Upstream EbookContent does not accept suffix Range forms such as `bytes=-N` (416); absolute ranges work
- No renewal submission
- No revocation submission
- No expiry write-back to Koha
- No production portal service architecture (systemd/nginx/pm2, etc.)
- Local Windows environment is the approved controlled target for continuation
- Loan sync feature flag defaults to `false` in `.env.example` (local controlled may set `true`)
- Next step: checkpoint / deploy-controlled live return verification (renewal/revocation/expiry remain out of scope)

---

## Safety rules

- Do not create business records with SQL
- Do not put OAuth or Koha calls in the browser
- Do not commit secrets, `.env`, dumps, or backups
- Do not auto-link loans by patron+biblio alone
- Do not grant reader access for `KOHA_PLUGIN` rows unless `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=true` and fresh authoritative verification succeeds
- Do not fall back to stale local My Loans data after an upstream sync failure when the loans flag is enabled
- Do not convert `LOCAL` rows into `KOHA_PLUGIN`
- Do not perform Koha writes from My Loans synchronization (read + local shadow upsert only)
- Do not leave `DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=true` after a controlled verification unit; restore `false` unless a release decision says otherwise
- Do not enable `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED` against live data until a separately authorized live return verification unit
- Do not implement renewal/revocation/expiry write-back without a separately authorized unit

---

## Troubleshooting

| Symptom | Safe check |
|---------|------------|
| Prisma `P1001` | PostgreSQL service running; host/port/role/database in `DATABASE_URL` |
| PostgreSQL unavailable | `Get-Service *postgres*`; test TCP to the configured port |
| Missing request correlation | Confirm portal created `EbookAccessRequest` before plugin POST; UUID must match `portal_request_id` |
| Biblio mismatch | `Ebook.kohaBiblioId` must equal plugin loan `biblio_id` |
| Upstream OAuth failure | Verify `KOHA_CLIENT_ID` / `KOHA_CLIENT_SECRET` and `KOHA_API_URL`; never log secret values |
| Service actor not allowlisted | Plugin must allowlist the portal service actor (plugin docs; actor 53 in controlled lab) |
| Port 3100 in use | Stop leftover E2E/dev servers before re-running `test:e2e` |
| E2E process cleanup | Both E2E runs must return to the shell; kill orphan node/playwright if a run is aborted |
| Feature flag false | Sync paths remain inactive until `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=true` |
| Login OK but upstream 401 | Portal session is independent of Koha OAuth; refresh service token / check client credentials separately |

---

## Phase 3B local live verification (completed)

Controlled outcome: `PHASE3B_PORTAL_LOAN_SYNC_LOCAL_LIVE_VERIFIED`

| Item | Value |
|------|-------|
| Koha host | `192.168.5.113` |
| Controlled patron | `52` |
| Plugin request | `8` |
| Plugin loan | `2` |
| Historical request 7 | not reconstructed |

## Phase 4A local live verification (completed)

Controlled outcome: `PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT_LOCAL_LIVE_VERIFIED`

| Item | Value |
|------|-------|
| Koha host | `192.168.5.114` |
| Controlled patron | `57` |
| Biblio | `3` |
| Plugin request | `9` |
| Plugin loan | `3` |
| Local request | `ca7c52bd-a4b4-445d-8763-f7d6d661831c` |
| Local shadow | `75f0ef7b-dec3-4dc2-a1aa-268e6e0cdb5e` |
| Navigation / progress | live verified |
| Final reader flag | `false` |

Phase 4A is implemented and locally live-verified. The feature flag remains disabled pending the next controlled release/deployment decision. Koha and Digital Circulation remained read-only during verification.

## Current next task

Phase 4A is complete. Phase 4B authoritative patron return is **implemented in portal source** behind `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=false` and is **not live-verified**.

Next controlled unit (separately authorized): checkpoint/deploy-controlled live return verification. Do **not** enable the returns flag or return controlled live loan `3` until that unit authorizes it.

Renewal, staff revocation, and automatic expiry synchronization remain out of scope until separately authorized. Production deployment and default-enabling reader/returns flags remain out of scope until separately decided.

---

## Related documentation

- `docs/PHASE4B_AUTHORITATIVE_PATRON_RETURN.md`
- `docs/PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT.md`
- `docs/PROJECT_CHECKPOINT_PHASE3B.md`
- `docs/PHASE3B_SCHEMA_AND_ACCESS_ISOLATION.md`
- `docs/PHASE3B_PORTAL_LOAN_SYNC_FOUNDATION.md`
- `docs/KOHA_BACKED_REQUEST_ORCHESTRATION.md`
- Plugin handoff: https://github.com/naeemhck/Koha_Digital_Circulation_Plugin (branch `feature/phase2c-loan-issuance-foundation`)
# Phase 5 lifecycle worktree

The uncommitted `feature/phase5-authoritative-loan-lifecycle` worktree adds
disabled-by-default authoritative renewal and expiry orchestration plus
revocation/expiry reconciliation. Read
`PHASE5_AUTHORITATIVE_LOAN_LIFECYCLE.md` before review. It must not be enabled,
deployed, committed, or merged until a separately authorized checkpoint and
all validation gates pass.
