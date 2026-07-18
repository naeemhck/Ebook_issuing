# Project Development Status Report

## 1. Report metadata

- **Report date:** 2026-07-16
- **Portal repository:** `D:\Library_project`
- **Portal branch:** `v4-koha-backed-reader`
- **Portal commit:** `aa5930647e00b77b9eebba05d10f214c3467e4bc`
- **Working tree:** Not clean. Nineteen tracked files are modified and many implementation, test, migration, and report files are untracked. The current implementation is materially ahead of the commit. Nothing was reset, stashed, cleaned, or discarded.
- **Koha:** `koha-common 26.05.01-1`, instance `library`
- **Plugin:** `Koha::Plugin::Com::Ecombranding::EbookContent` version `0.1.2`; package `koha-plugin-ebook-content-0.1.2.kpz`
- **Environment inspected:** Windows portal source/tests/reports; Windows plugin source/package/reports; Debian VM `192.168.133.129` through passwordless read-only SSH; two credential-free live HTTP probes with response bodies discarded.
- **Current service facts:** Apache 2.4.68 is active; `enable_plugins=1`; installed plugin source reports `0.1.2`; `ap_trust_cgilike_cl` is present in Apache configuration; Plack is **not running** for `library`.
- **Scope limitations:** No credentials, bearer tokens, cookies, PDF bytes, database contents, Koha upload paths, or configuration contents were inspected. No credentialed API matrix or browser workflow was rerun. No portal/plugin source, database, migration state, Koha configuration, service, upload, or mapping was changed.

## 2. Executive summary

The project implements a controlled student eBook lending portal in which Koha remains the bibliographic and PDF authority while the portal owns authentication sessions, digital loans, reader authorization, expiry/return, progress, and student-facing audit records. The custom Koha plugin supplies authenticated metadata and file-backed PDF delivery, including GET, HEAD, strict single-range 206, and explicit 416 behavior. The portal implements strict `local|koha` storage modes, server-side OAuth, metadata-only shadow rows, Koha-backed search, issue and return workflows, short-lived reader tokens, a protected same-origin PDF proxy, and a PDF.js reader.

The current blocking issue is the reader-opening path for the observed loan `8b7262fc-6699-4c48-b663-172bd48451bf`. Runtime logs classify it as `INVALID_MAPPING`/`LOAN_MAPPING_INVALID`; therefore Continue Reading is denied before a usable reader session is established. Current source shows that this classification can mean the loan/eBook identifiers disagree or current Koha mapping metadata fails the portal's active/private/permanent/`EBOOK_PDF` policy. The exact subtype is **UNVERIFIED** because database and credentialed API inspection were prohibited. In addition, today's credential-free requests to the installed plugin routes timed out after 10 seconds, despite Apache being active; older live reports describe successful protected requests. This conflict requires an operator-side live recheck.

Readiness:

- **Supervisor demonstration:** PARTIAL. Architecture, source, tests, packaging, and previously captured sanitized API evidence are safe to show. Do not demonstrate Continue Reading as a successful live workflow.
- **Development integration:** PARTIAL. The code and automated contracts are substantial, but the dirty/uncommitted worktree, unapplied newest migration, and skipped database tests require consolidation.
- **Live acceptance:** BLOCKED by the invalid mapping/reader failure and incomplete browser/network verification.
- **Production:** Not ready. Deployment, database, ingress, browser, security, operational, performance, and rollback acceptance remain incomplete.

## 3. Project objective

The objective is to let authenticated COMSATS/Junaid Zaidi Library patrons discover, issue, read, resume, and return controlled eBooks without turning a private Koha upload into a public file or duplicating the permanent PDF.

Koha owns bibliographic/MARC metadata, the only permanent PDF, `EBOOK_PDF` upload classification, privacy/permanence, biblio-to-upload mapping, mapping activation/replacement, and the API service-account allowlist. The portal owns patron sessions, discovery UI, metadata-only shadows, digital issue policy, concurrency, expiry/return/revocation, reader sessions, the same-origin protected proxy, progress, and portal audit events. OAuth credentials and Koha bearer tokens remain server-side; the browser receives only portal session state, safe metadata, and a short-lived portal reader token.

## 4. Current architecture

```text
Librarian
  -> Koha staff upload (private + permanent + EBOOK_PDF)
  -> plugin mapping (biblio -> existing Koha upload)
  -> plugin service-account allowlist

Student browser
  -> same-origin portal login/session
  -> /api/catalog/search -> portal -> Koha OAuth -> Koha biblios + plugin metadata
  -> select biblio -> metadata-only portal shadow
  -> POST /api/issues -> portal PostgreSQL digital loan
  -> POST /api/secure/request-token -> ownership/active/expiry/mapping checks
  -> PDF.js GET|HEAD /api/reader/{issueId}/document + portal reader token
       -> portal server obtains/caches Koha OAuth token
       -> plugin /contrib/ebookcontent/.../content
       -> file-backed full/range response streamed through portal
  -> progress/return -> portal PostgreSQL; reader sessions revoked on end of access

Storage ownership
  Koha mode: Koha PDF only; portal stores safe metadata and identifiers, not bytes/path/URL.
  Local mode: protected portal disk storage is an explicit rollback mode.
  There is no automatic cross-mode fallback.
```

OAuth is client-credentials server-to-server. `KohaClient` caches tokens in process memory, deduplicates concurrent refresh, refreshes before expiry, and `KohaFileService` performs one retry after an upstream 401. Search first queries Koha biblios, then filters candidates through plugin metadata validation. The issue lifecycle is `ACTIVE -> RETURNED|EXPIRED|REVOKED`; access additionally depends on current ownership, eBook status, and current mapping validity.

## 5. Completed Koha work

| Area | Implementation and files/routes | Evidence/status | Remaining caveat |
|---|---|---|---|
| Plugin framework | Koha plugin framework and contrib route loader; `enable_plugins=1` | **LIVE PASS:** SSH 2026-07-16 | Plack is stopped; current requests use the Apache/CGI path. |
| Plugin package | Version 0.1.2, correct six-file Koha tree | **PASS:** archive inspected; SHA-256 `f60b7b022251a14185f2493d5a32bba23b95d215523344982e6199d5a8e8f659` | Package build tests are historical, not rerun today. |
| Installation | Installed module reports 0.1.2 | **LIVE PASS:** read-only SSH | Installed controller byte identity was documented on 2026-07-14, not rehashed today. |
| Namespace/routes | `ebookcontent`; metadata/content under `/api/v1/contrib/ebookcontent/ebooks/{biblio_id}` | **SOURCE PASS** | Today's credential-free route probes timed out; current dispatch is not independently accepted. |
| Mapping table | Plugin-owned one-biblio/one-upload table, active flag and integrity caches; install/upgrade creates it; uninstall preserves mappings/uploads | **SOURCE PASS; historical live evidence** | Current mapping row was not queried. Historical report records Biblio 1 -> Upload 2. |
| Staff configuration | Mapping, activation, allowlisted patron IDs; Koha 26.05 template include fixed | **SOURCE/HISTORICAL PASS** | Logged-in staff-page rendering and the known missing category/privacy/permanence table columns remain UI acceptance gaps. |
| Upload validation | Existing `Koha::UploadedFiles` record; permanent, private, `EBOOK_PDF`, `.pdf`, nonempty, readable, `%PDF-`; realpath containment | **AUTOMATED PASS** | A current live invalid-upload suite was not independently rerun. |
| Authorization | `x-koha-authorization` on every explicit route plus controller service-account patron-ID allowlist | **SOURCE/AUTOMATED PASS** | Current allowlist value was not printed or rechecked. |
| OAuth | Core `/oauth/token` remains in merged spec; protected 2026-07-14 calls used the existing OAuth client | **DOCUMENTED LIVE PASS, not rerun** | Today's credential-free routes timed out; no secret-based token call was allowed. |
| Metadata | Safe JSON; no internal path/public URL | **AUTOMATED PASS; current live UNVERIFIED** | No current credentialed metadata request was made. |
| GET | `Mojo::Asset::File` sends the existing Koha file | **AUTOMATED PASS; documented live 200/30,097 bytes** | The successful live result predates today's timeout. |
| HEAD | Authenticated GET route handles HEAD after full validation, without a file asset | **AUTOMATED PASS; documented live 200** | Current live HEAD timed out without credentials. |
| 206 | Strict bounded/open-ended single range with `Content-Range` | **AUTOMATED PASS; documented live 206/1,024 bytes** | Browser PDF.js range behavior remains unaccepted. |
| 416 | Rejects malformed, suffix, multi, reversed, past-EOF, and oversized ranges; explicit `Content-Range: bytes */TOTAL` | **AUTOMATED PASS; documented live 416** | Not rerun today. |
| Denials | Missing auth 401 at Koha boundary; non-allowlisted 403; wrong biblio 404; invalid mapping/upload denial | **AUTOMATED PASS; historical direct unauth 401** | Unauthorized-account/wrong-biblio/current invalid-upload cases were not credentialed live checks today. |
| Content-Length | Controller sets exact lengths. Apache setting `ap_trust_cgilike_cl` is now present | **CONFIGURATION PASS; post-correction response UNVERIFIED** | Earlier live report captured Apache stripping the header and using chunked transfer. No evidence file proves the corrected end response; today's probes timed out. |
| No second copy | Plugin streams Koha's existing file and package contains no PDF | **SOURCE/AUTOMATED PASS** | Portal end-to-end no-copy observation remains pending. |

The evidence conflicts over Plack: an older maintenance report says it was restarted/running, while both the 2026-07-14 content review and today's SSH check say Plack is not running. The current fact is “Plack stopped; Apache active.”

## 6. Completed portal backend work

| Area | Status | Current implementation/evidence | Caveat |
|---|---|---|---|
| Configuration | COMPLETE | Zod validation; backend-only secrets; bounded timeouts/ranges | Deployment environment values not printed or audited. |
| Storage modes | COMPLETE | `PDF_STORAGE_MODE=local|koha`, default `local`, unsupported modes fail | Live behavior in both deployed modes not accepted. |
| Mode isolation | COMPLETE | Koha mode does not read local PDFs; local mode does not use Koha content; no fallback | Automated evidence only. |
| OAuth caching | COMPLETE | In-memory expiry/skew cache, shared refresh promise | Live cache timing/rotation unmeasured. |
| KohaFileService | COMPLETE | Validated metadata, one 401 retry, safe error mapping, Web-to-Node streaming | Current upstream availability is conflicting. |
| Metadata validation | COMPLETE | Positive/matching IDs, active/private/permanent/category/MIME/size/hash policy | Live current mapping fails somewhere in this boundary; exact field is unknown. |
| Shadow records | COMPLETE | Upsert by Koha biblio; safe caches; no bytes/path/URL/token | Latest live row relationships not inspected. |
| OPAC resolution | COMPLETE | Positive `biblioId`, authenticated resolution, safe serializer | Browser acceptance pending. |
| Catalogue search | PARTIAL | Bounded/debounced Koha search and per-result mapping validation | Live backend query returned zero mapped results; positive browser result not accepted. |
| Issue creation | PARTIAL | Transactional policy/concurrency/duplicate checks; Koha metadata refreshed before issue | User history reports live success, but status code/database row were not independently inspected. |
| Return | COMPLETE | Ownership check, idempotent return, reader-session revocation | Real database/browser return pending. |
| Expiry | COMPLETE | Reconciliation plus scheduled job and reader-session revocation | Clock/job/deployment acceptance pending. |
| My eBooks | COMPLETE | Patron-only normalized list; active/expired/returned/invalid; safe fields | Current loan becomes invalid because mapping validation fails. |
| Reader sessions | BLOCKED | Random memory-only browser token; hash persisted; ownership/expiry/mapping checks | Observed current loan denied as `INVALID_MAPPING`. |
| Protected document proxy | PARTIAL | Session + reader bearer, approved headers only, GET/HEAD/range streaming | Cannot be accepted end-to-end until reader session succeeds. |
| Progress | PARTIAL | Load/upsert, elapsed time, ownership and current-access checks | Live persistence/resume not accepted. |
| Admin surface | PARTIAL | Koha-mode file/mapping administration disabled; separate loan dashboard exists | New admin audit migration is not applied; admin browser acceptance pending. |
| Error mapping | COMPLETE | Safe 4xx/5xx classifications; route-specific login/catalogue/reader messages | Exact current upstream/mapping subtype is not logged to user-safe output. |
| Logging/audit | PARTIAL | Structured safe auth/loan events, access events, admin audit service | Retention/monitoring/redaction review and real DB evidence pending. |
| Rollback | COMPLETE | Documented explicit switch back to `local` | Operational rollback drill not run. |

## 7. Completed frontend work

| Feature | Status | Evidence and live boundary |
|---|---|---|
| Institutional theme | PARTIAL | COMSATS/Junaid Zaidi Library shell, inspected official assets/tokens, responsive CSS, 10 contract tests; no current visual/browser acceptance. |
| Session restoration | PARTIAL | `/api/auth/me`, Strict Mode abort handling, anonymous 200 handling, retry state; automated PASS. Browser restoration remains pending. |
| Login | PARTIAL | Koha lookup + configured password-validation flow, safe error separation; automated PASS. A prior screenshot showed failure before the permission correction; current real-patron login was not rerun here. |
| OPAC destination | PARTIAL | Preserves safe internal `/ebooks/access?biblioId=...`; rejects external destinations; automated PASS, browser pending. |
| Catalogue search/cards | PARTIAL | Debounce/abort/sequence guard, title/author/ISBN cards, empty/error states; backend live zero-result probe only. |
| eBook detail | PARTIAL | Safe metadata, availability and policy; browser pending. |
| Issue action | PARTIAL | Non-retried POST, pending state, returned issue/expiry handling; reported live use but not independently rerun. |
| Active-loan display | PARTIAL | “Active License Found,” expiry, Continue Reading and Return controls exist; observed current loan is invalidated by mapping checks. |
| Continue Reading | BLOCKED | Uses authoritative issue ID, repeated-click guard, reader-specific errors; runtime logs show `INVALID_MAPPING`. |
| Reader session | BLOCKED | Relative POST and in-memory token contract tests pass; live token creation for current loan does not. |
| PDF.js | PARTIAL | Relative protected URL, bearer header, `withCredentials`, worker asset, no manual Blob; no accepted live render/network trace. |
| Progress | PARTIAL | Restore, 30-second updates and exit flush implemented; live resume unverified. |
| Return/expiry | PARTIAL | UI states and API calls exist; live browser transitions unverified. |
| Error separation | PARTIAL | Login/content/catalogue/reader messages and success/error banner clearing implemented; automated contracts pass. Need browser confirmation that conflicting messages no longer co-render. |
| Responsive/accessibility | PARTIAL | Responsive layout, labels, status regions, keyboard-friendly controls in source; no formal WCAG, screen-reader, contrast, or device matrix. |
| Admin-surface removal | COMPLETE for file administration | Koha mode hides/disables portal eBook file/mapping administration. A loan-operations dashboard remains intentionally separate. |

Features existing in code must not be presented as live-accepted where the table says PARTIAL or BLOCKED.

## 8. Database and persistence

Prisma defines `Ebook`, `AccessPolicy`, `EbookIssue`, `ReaderSession`, `ReadingProgress`, `AccessEvent`, `DownloadLog`, and `AdminAuditLog`. `Ebook` can be `LOCAL` or `KOHA`; Koha rows store the biblio/upload identifiers and safe cached title/file metadata, not PDF bytes, filesystem paths, public URLs, or OAuth material. Issues bind one patron ID to one portal eBook and carry issued/expiry/return/revocation state. Reader sessions store only a token hash, activity, expiry and revocation. Progress is one row per issue. `portal_sessions` is assumed to be PostgreSQL-backed through `connect-pg-simple`; MemoryStore is test-only.

The migration chain contains the initial schema, protected PDF metadata, `portal_sessions`, Koha shadow metadata, and the new admin audit enum values. Existing reports say the Koha shadow migration was applied. The newest `20260716090000_add_admin_loan_audit_actions` migration was explicitly **not applied**. Current database migration status was not queried in this report, so the complete deployed migration state is **UNVERIFIED**. Four database-gated tests were skipped because an isolated `TEST_DATABASE_URL` was not configured.

In Koha mode the design creates no second persistent PDF copy: only metadata is persisted and bytes are streamed. In local mode a protected portal-managed copy is intentional and isolated as rollback behavior.

## 9. Security controls

Implemented controls include: Koha-backed patron verification; server-side service-account OAuth; secrets excluded from browser configuration; in-memory token cache/deduplication; one retry after upstream 401; regenerated PostgreSQL sessions and HTTP-only cookies; random reader tokens stored as hashes; loan ownership, active-state, expiry, return/revocation, current eBook and mapping checks; plugin allowlist; private/permanent/`EBOOK_PDF`/PDF-signature validation; realpath containment; same-origin portal proxy; no public PDF URL; strict single-range parsing and bounded local ranges; approved-header forwarding; controlled error messages; explicit storage-mode isolation; and no silent fallback.

Automated evidence covers auth roles, spoofed identity denial, secret absence, token behavior, metadata rejection cases, ownership/return/expiry/mapping failures, range contracts, route authorization, path exposure scans, and no-copy package behavior. Historical live evidence covers installed plugin 0.1.2, protected GET/HEAD/206/416 and an unauthenticated 401. Today's read-only checks cover installed version/framework/Apache configuration, but the live HTTP routes timed out.

Deferred security verification includes: real patron/service-account least privilege; session cookie behavior behind production TLS/proxy; CSRF posture for all mutation routes; credential/token rotation; rate-limit behavior; browser storage/network inspection; post-return/expiry/revocation denial; cross-account access; current plugin allowlist; upload replacement race behavior; audit retention; dependency/SCA review; penetration testing; and production ingress/HTTP2 behavior. No “fully secure” claim is made.

## 10. Testing summary

| Test category | Latest result | Environment/date | Limitations |
|---|---|---|---|
| TypeScript | PASS, `tsc --noEmit` | Windows, 2026-07-16 | Static type check only. |
| Prisma validation | PASS | Windows, 2026-07-16 | Valid schema does not prove deployed migrations. |
| Portal unit/integration | **119 passed, 4 skipped, 0 failed; 13 files** | Vitest/Windows, 2026-07-16 | Four isolated-DB cases skipped; most Koha/browser dependencies mocked. |
| Production build | PASS | Vite 6.4.3 + esbuild, Windows, 2026-07-16 | Nonfatal 762 kB JS/PDF.js chunk warning. |
| Prisma generate | Not run today | Earlier report: generated enums but query-engine DLL replacement hit `EPERM` | Stop locking process and rerun before deployment. |
| Koha plugin native suite | PASS, 7 files/85 assertions | Debian report, 2026-07-13/14 | Historical; not rerun during read-only report. |
| Package integrity | PASS, six entries; SHA-256 verified | Windows, 2026-07-16 | Does not prove deployment behavior. |
| Live Koha protected API | Documented: GET 200, HEAD 200, range 206, invalid 416 | `CONTENT_LENGTH_LIVE_REVIEW.md`, 2026-07-14 | Predates current timeout; post-Apache Content-Length preservation unverified. |
| Live route probe | FAIL/TIMEOUT, HTTP 000 after 10 s | Windows -> Koha, 2026-07-16 | No credentials/body; proves only that current request did not complete. |
| Frontend browser | PENDING | Manual guides | No accepted current screenshots/Network trace. |
| PDF.js range | Automated component/service contracts PASS; live browser PENDING | Vitest/reports | No proof of actual range sequence/no full fallback. |
| Failure tests | PASS for modeled auth, policy, mapping, expiry, return, 401/retry, malformed metadata/range | Vitest/plugin suites | Current production failure subtype unverified. |
| Rollback tests | Documentation/static mode tests PASS; operational drill PENDING | Windows | No deployed switch/restart performed. |
| Performance/load | DEFERRED | None | No concurrency, large-file, memory, latency, or soak evidence. |

Earlier totals (51, 61, 69, 91, 94, 107) are historical checkpoints and are not added together. The current total is 119 passed plus 4 skipped.

## 11. Current defects and blockers

### Active defects

| Title | Severity/workflow | Evidence and cause | Status / next action |
|---|---|---|---|
| Current loan rejected as `INVALID_MAPPING` | **P0 High**, My eBooks/Continue Reading/progress | Runtime logs for loan `8b7262fc-6699-4c48-b663-172bd48451bf` show `LOAN_MAPPING_INVALID` and repeated `LOAN_ACCESS_DENIED`. Source returns this when a loan/eBook ID differs or current mapping policy validation fails. Exact subtype is **UNVERIFIED**. | BLOCKED. Capture one sanitized request/response and server-side error code, then read-only compare loan eBook/biblio IDs with plugin metadata; correct only after review. |
| Live Koha API responsiveness conflict | High, all Koha-backed operations | Apache active, Plack stopped; two credential-free plugin-route probes returned HTTP 000/timeouts. Older protected live report passed. | PARTIAL/UNVERIFIED. Check Apache error/access logs and CGI health read-only; rerun sanitized missing-auth and credentialed matrix under administrator control. |
| Continue Reading/PDF.js live acceptance | High, core reader | Code/tests exist, but current token creation is blocked and no browser Network/render evidence exists. | BLOCKED. Resolve mapping first, then run the manual matrix. |
| Database-gated tests skipped | Medium, persistence/lifecycle/admin | Four Vitest tests skipped without isolated `TEST_DATABASE_URL`. | PENDING. Provision isolated test DB, apply reviewed migrations there, run all four. |
| New admin audit migration unapplied | Medium, admin dashboard | `20260716090000...` exists; implementation report says it was not applied. | PENDING. Review/apply only in isolated test/deployment workflow. |
| Prisma engine DLL lock | Medium, deployment tooling | Earlier `prisma generate` could not replace Windows query-engine DLL (`EPERM`). Lint/tests/build pass. | PENDING. Stop locking process and rerun generate before deployment; do not edit migrations. |
| Browser validation missing | High acceptance risk | No current credentialed visual/Network run; earlier browser-control failed before navigation. | PENDING. Execute documented manual workflows in a supported browser. |
| Positive live catalogue acceptance missing | Medium | Backend OAuth search reached Koha for `Synthetic` but returned zero mapped results. | PENDING. Use a safe known query matching an active mapped biblio and verify selection/issue. |
| Post-correction Content-Length | Medium interoperability | Apache trust setting exists now; only pre-correction report captures chunked output. Today's requests timed out. | UNVERIFIED. Rerun full/HEAD/206 response header and byte-count matrix. |

The earlier simultaneous success plus “This eBook is not currently available” symptom was caused by a generic reader 404 message and stale banners. Source now clears stale banners and uses reader-specific mapping. Whether conflicting messages are eliminated in a real browser is **UNVERIFIED**, so this is an acceptance item rather than a confirmed active code defect.

### Resolved during development

Resolved items are detailed in Section 12 and are not counted as active blockers unless current evidence contradicts them.

## 12. Resolved major issues

| Previous symptom | Root cause | Resolution | Current verification |
|---|---|---|---|
| Sessions failed/persisted unreliably | Missing/incorrect `portal_sessions` deployment and session-store assumptions | PostgreSQL session table/store, regeneration/save/destroy error handling | Automated PASS; deployed DB state not inspected today. |
| Patron sign-in failed/misclassified content errors | Patron lookup and password verification/permission contract; content state coupled to login messaging | Dedicated password-validation support and safe auth/content state separation | Automated PASS; real patron live login not rerun. |
| Plugins disabled | `enable_plugins`/loader configuration off | Administrator enabled framework | Current SSH PASS (`enable_plugins=1`). |
| Stock Koha had no safe OAuth private-upload content contract | Staff CGI/upload behavior was not suitable | Custom OAuth plugin with mapping and validated streaming | Source/package PASS; live acceptance needs refresh. |
| Explicit OpenAPI HEAD broke API loading/OAuth route | Mojolicious 9.22 route class has no `head` method | Removed explicit HEAD operation; GET route handles HEAD | Native/merged-spec PASS; installed 0.1.2 confirmed. |
| Apache removed CGI Content-Length | Apache 2.4.59+ does not trust CGI-supplied length by default | Scoped `ap_trust_cgilike_cl` setting added | Setting confirmed; end-response preservation **UNVERIFIED**. |
| Signed-out session appeared as fatal failure | React Strict Mode cleanup `AbortError` became stale error | Ignore expected abort, clear stale errors, validate `/api/auth/me` | Automated PASS; browser pending. |
| Login failure displayed content-service message | Shared error/state mapping | Separate login, catalogue, content and reader error mappings | Automated PASS; browser pending. |
| No Koha-backed discovery | Portal only listed local rows | Added bounded Koha biblio search plus plugin metadata filtering | Automated PASS; live transport zero-result only. |
| Earlier Continue Reading returned `PDF_NOT_AVAILABLE` for stale `LOCAL` shadow | Reader guard rejected before revalidation | Reader-token path now validates metadata and calls `syncKohaShadow` | Automated PASS. A **different/current** `INVALID_MAPPING` condition remains. |
| Missing patron loan management | No normalized My eBooks/return lifecycle | Added `/api/loans/my`, idempotent return, statuses and UI | Automated PASS; current mapping makes one loan invalid. |

## 13. Completion percentage

| Area | Estimate | Justification |
|---|---:|---|
| Koha plugin | 90% | Source/package/native tests and installation exist; current API responsiveness and post-correction headers need reacceptance. |
| Portal backend | 86% | Major services/routes/policies are implemented and tested; live mapping, DB-gated cases and deployment validation remain. |
| Portal frontend | 78% | Full workflow UI exists, but browser/visual/accessibility acceptance is incomplete and reader opening is blocked. |
| Catalogue/discovery | 78% | Search contracts pass and live transport was reached, but no positive mapped browser result is accepted. |
| Lending lifecycle | 82% | Issue/list/return/expiry/revoke/restore code is broad; live lifecycle and newest migration remain pending. |
| Protected reader | 62% | Strong plugin/proxy/PDF.js code and tests, but current reader session fails and no live browser range proof exists. |
| Database | 72% | Schema/migrations are substantial; newest migration is unapplied and four DB tests are skipped. |
| Automated testing | 86% | 119 portal tests and 85 plugin assertions pass; DB/browser/performance coverage gaps remain. |
| Live acceptance | 45% | Historical plugin calls and some portal observations exist, but current route timeout/mapping failure/browser gaps block acceptance. |
| Security validation | 72% | Controls and negative tests are extensive; production/session/least-privilege/browser/penetration evidence is deferred. |
| Production readiness | 40% | No complete deployment, observability, performance, operational, security, browser, or rollback acceptance. |
| Documentation | 92% | Detailed diagnosis, implementation, validation and rollback documents exist; some historical claims conflict and need consolidation. |

- **Core development: 84%.** Most intended code paths exist and current static/unit/build validation passes; remaining work is concentrated in integration and deployment evidence.
- **End-to-end acceptance: 55%.** Login/discovery/issue history is promising, but the current reader is blocked and the browser/API matrix is incomplete.
- **Production readiness: 40%.** Production operational and security proof is well behind implementation.
- **Overall project: 68%.** This weights working code strongly but discounts uncommitted state, migration/test gaps, current live conflict, and missing reader acceptance.

## 14. 30% milestone demonstration

### SAFE TO DEMONSTRATE

- The responsibility-boundary diagram and “no second permanent copy” design.
- The reviewed Koha staff upload/mapping concept using sanitized historical evidence; avoid opening sensitive upload paths or settings.
- Installed plugin 0.1.2, package tree/hash, OpenAPI routes, validation/authorization/range design.
- Sanitized historical OAuth/API status matrix, clearly dated and labelled as prior evidence.
- Current automated checks: TypeScript, Prisma validation, 119 passed/4 skipped, production build, plugin 85 assertions.
- Student login/catalogue/issue/active-license UI as a code or controlled test-mode demonstration. If live, state that current API responsiveness and mapping are under investigation.
- Current My eBooks/admin dashboard UI states using non-sensitive test data.

### DO NOT DEMONSTRATE LIVE YET

- **Do not present Continue Reading as a successful workflow.** The current loan is denied as `INVALID_MAPPING`.
- Do not promise a live PDF.js render, range sequence, progress resume, return/expiry/revocation denial, or cross-account denial.
- Do not claim post-Apache-correction Content-Length preservation.
- Do not demonstrate portal librarian PDF/mapping administration in Koha mode; that responsibility intentionally remains in Koha.
- Do not expose credentials, tokens, cookies, upload IDs beyond approved synthetic references, filesystem paths, or PDF contents.

## 15. Remaining work

### P0 — current blocker

1. **Resolve `INVALID_MAPPING`.** Components: `server.ts`, `loanLifecycleService.ts`, `kohaShadowService.ts`, plugin metadata route, current loan/shadow/mapping. Dependency: administrator-approved read-only DB/API evidence. Acceptance: same loan passes metadata policy, loan eBook ID and synchronized shadow ID agree, reader-session POST succeeds without changing security rules. Effort: **medium**.
2. **Establish current API health.** Components: Apache CGI path, Koha API logs/status, plugin loader. Dependency: administrator log access. Acceptance: credential-free missing-auth returns promptly and a secret-safe credentialed matrix completes. Effort: **small to medium**.

### P1 — before end-to-end acceptance

3. Apply the new audit enum migration in an isolated test DB; run all four skipped tests. Components: Prisma/test environment. Acceptance: zero skips/failures and persisted audit/lifecycle rows. Effort: **medium**.
4. Run positive mapped catalogue -> detail -> issue -> active-loan browser workflow. Acceptance: exact relative portal calls and no stale banners. Effort: **medium**.
5. Run reader token -> PDF.js GET/HEAD/206/416 -> navigation -> progress resume. Acceptance: correct byte ranges/headers, no browser-to-Koha, no full-Blob workaround. Effort: **medium**.
6. Run ownership, missing-auth, unauthorized-account, wrong-biblio, return, expiry and revoke denial matrix. Effort: **medium**.
7. Verify Apache Content-Length correction through every intended ingress. Effort: **small to medium**.
8. Verify no second PDF copy before/after portal reading and replacement. Effort: **small**.

### P2 — before production

9. Consolidate/review/commit the dirty worktree and migration ordering. Acceptance: reproducible clean checkout/build. Effort: **medium**.
10. Clear Prisma DLL lock and regenerate the client in the deployment build. Effort: **small**.
11. Complete TLS/proxy/cookie/CSRF, least-privilege, dependency, audit-retention and penetration review. Effort: **large**.
12. Add monitoring for Koha latency/OAuth/mapping/reader failures without secrets. Effort: **medium**.
13. Run large-PDF, concurrency, memory, timeout, recovery and soak tests. Effort: **large**.
14. Perform backup/restore, migration rollback strategy and explicit local-mode operational drill. Effort: **large**.
15. Complete WCAG/device/browser validation and PDF.js compatibility matrix. Effort: **medium to large**.

### P3 — optional improvements

16. Add code splitting for the large PDF.js/frontend bundle. Effort: **medium**.
17. Add DOM/browser automation and visual regression coverage. Effort: **large**.
18. Add the documented plugin mapping-table category/privacy/permanence columns. Effort: **small** after separate review.
19. Add approved operational exports/retention controls for the loan dashboard. Effort: **medium**.

## 16. Recommended next implementation sequence

1. Preserve the current logs and record the failing loan/request endpoint/status without credentials.
2. Confirm whether `INVALID_MAPPING` was emitted by My eBooks validation, active-loan validation, or reader-token creation.
3. Read-only compare the loan's `ebook_id`/biblio with the shadow row; do not edit it.
4. Call plugin metadata for that biblio using an administrator-held token with only status/safe fields captured.
5. Identify whether the failure is missing/inactive mapping, wrong upload policy, upstream timeout, request `ebook_id` mismatch, or shadow identity mismatch.
6. Review the smallest correction; preserve authoritative Koha validation and do not add fallback.
7. Add a regression test matching the confirmed subtype, then implement only the reviewed fix.
8. Re-run TypeScript, Prisma validation, all portal tests, build, and plugin tests if plugin code changes.
9. Re-run missing-auth and credentialed metadata/GET/HEAD/206/416/denial API matrix.
10. Verify post-correction Content-Length and exact byte counts through Apache.
11. Apply migrations to an isolated test DB and run the four skipped cases.
12. Run the positive catalogue/issue/My eBooks/Continue Reading browser workflow.
13. Verify PDF.js range/network/progress/return/expiry/revocation behavior and no browser-to-Koha traffic.
14. Verify no second persistent PDF and no sensitive values in responses/storage/logs.
15. Consolidate the worktree and produce a reviewed deployment/rollback release candidate.

## 17. Supervisor discussion summary

### One-minute summary

The portal and Koha plugin architecture is largely implemented: Koha keeps the only private PDF and mapping, while the portal controls student loans and protected reading. Current local quality gates pass with 119 tests and a production build, and plugin 0.1.2 is installed. The missing milestone is reliable end-to-end reading: the current loan is rejected as an invalid mapping, current plugin route probes timed out, and browser/PDF.js acceptance is incomplete. Overall status is approximately 68%; it is suitable for an architecture and progress demonstration, not a production or successful reader demonstration.

### Five-minute summary

Koha 26.05 has a custom `ebookcontent` plugin that validates private permanent `EBOOK_PDF` uploads, maps them to biblios, authorizes an OAuth service account, and streams full/range content without a second copy. The portal has PostgreSQL sessions, explicit local/Koha modes, server-only OAuth caching, metadata-only shadows, catalogue search, issues, My eBooks, return/expiry/revocation, reader tokens, a protected PDF proxy, PDF.js, progress and an admin loan dashboard. Automated evidence is strong: typecheck/schema/build pass, 119 portal tests pass, four isolated-DB tests skip, and the package's native suite historically passed 85 assertions. Live evidence is mixed: installed plugin/framework/Apache state is current, older protected API calls passed, but Plack is currently stopped, today's unauthenticated probes timed out, and the observed loan is `INVALID_MAPPING`. The next milestone is to diagnose that mapping without weakening validation, restore current API responsiveness, and complete the credentialed browser/network matrix.

### Key achievements

- Clear Koha/portal ownership boundary with no direct browser-to-Koha secret/content access.
- Custom authenticated private-file plugin with safe file-backed range delivery.
- Full portal lending and reader foundation with strict storage isolation.
- Strong automated and documentation/rollback coverage.

### Key limitations

- Current reader-opening failure and API responsiveness conflict.
- Browser, real database, performance and production security acceptance incomplete.
- Dirty/uncommitted implementation and unapplied newest migration.

### Current risk

The greatest risk is mistaking extensive code/test completion for live readiness. Current mapping/API state can still prevent the core reading workflow.

### Next milestone

Obtain a successful, sanitized, repeatable catalogue -> issue -> reader token -> PDF.js range -> progress -> return workflow for the mapped test eBook, with all denial/no-copy checks and zero skipped database tests.

## 18. Evidence index

Portal source: `server.ts`, `server/config.ts`, `server/koha/KohaClient.ts`, `server/koha/KohaFileService.ts`, `server/services/{kohaShadowService,catalogSearchService,loanLifecycleService,readerSessionService,adminLoanService}.ts`, `server/storage/PdfStorageService.ts`, `src/App.tsx`, `src/api/portalApi.ts`, `src/components/{PdfReader,MyEbooks,AdminEbookDashboard}.tsx`, `prisma/schema.prisma`.

Key routes: `/api/auth/me`, `/api/auth/patron/login`, `/api/catalog/search`, `/api/ebooks/access`, `/api/issues`, `/api/loans/my`, `/api/loans/:loanId/return`, `/api/secure/request-token`, `GET|HEAD /api/reader/:issueId/document`, progress/reading-history routes, and admin-loan routes.

Migrations: `20260711153000_initial_portal_database`, `20260712170000_add_portal_sessions`, `20260712233000_add_pdf_storage_metadata`, `20260714120000_add_koha_shadow_metadata`, `20260716090000_add_admin_loan_audit_actions`.

Tests: `server.test.ts`, `server/config.test.ts`, `server/koha/KohaClient.test.ts`, `server/koha/KohaFileService.test.ts`, storage/catalogue/loan/admin service tests, `src/api/portalApi.test.ts`, institutional theme and component contract tests.

Portal reports: `KOHA_PORTAL_INTEGRATION_REPORT.md`, `FRONTEND_BACKEND_CONTRACT_MATRIX.md`, `FRONTEND_SYNC_IMPLEMENTATION_REPORT.md`, `KOHA_CATALOG_SEARCH_DIAGNOSIS.md`, `KOHA_CATALOG_SEARCH_IMPLEMENTATION_REPORT.md`, `READER_OPEN_FAILURE_DIAGNOSIS.md`, `CONTENT_SERVICE_LOGIN_DIAGNOSIS.md`, `SESSION_RESTORATION_DIAGNOSIS.md`, My eBooks/admin reports, `README.md`, and `docs/*MANUAL_VALIDATION.md`/rollback guides.

Plugin source/reports: `Koha/Plugin/Com/Ecombranding/EbookContent.pm`, `Controller.pm`, `Path.pm`, `Range.pm`, `openapi.json`, `README.md`, `SECURITY.md`, `CHANGELOG.md`, `docs/LIVE_VALIDATION.md`; workspace `IMPLEMENTATION_REPORT.md`, `OPENAPI_HEAD_COMPATIBILITY_REVIEW.md`, `MAINTENANCE_EXECUTION_REPORT.md`, `CONTENT_LENGTH_LIVE_REVIEW.md`.

Package: `D:\KohaPluginWorkspace\koha-plugin-ebook-content\dist\koha-plugin-ebook-content-0.1.2.kpz`; SHA-256 `f60b7b022251a14185f2493d5a32bba23b95d215523344982e6199d5a8e8f659`.

Live observations used: current read-only SSH service/version/config booleans; current HTTP 000 timeouts; historical sanitized 30,097-byte full GET, HEAD, 1,024-byte 206, and 416 report; current user-supplied `INVALID_MAPPING` logs. No screenshots are claimed as current acceptance evidence.
