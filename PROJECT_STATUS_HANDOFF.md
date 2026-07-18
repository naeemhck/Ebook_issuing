# Project Status Handoff

## Identity

- Project: Student eBook Portal
- Institution: COMSATS University Islamabad — Junaid Zaidi Library
- Portal branch: `v4-koha-backed-reader`
- Koha version: `koha-common 26.05.01-1`
- Plugin: `Koha::Plugin::Com::Ecombranding::EbookContent`
- Plugin version: `0.1.2` installed and packaged
- Storage mode default: `local`; `koha` is explicit
- Current test biblio: `1` (historically verified; current mapping row not queried)
- Current upload: `2`, private permanent `EBOOK_PDF` (historical evidence; current row not queried)

## Architecture decision

Koha owns bibliography/MARC, the only permanent PDF, upload policy and biblio mapping. The portal owns patron sessions, search UI, metadata-only shadows, loans, expiry/return/revocation, reader sessions, progress and audit events. The browser calls only same-origin portal APIs; Koha OAuth secrets/tokens, direct content URLs, upload paths and public PDF URLs remain server-side.

## Completed

- Plugin 0.1.2 source/package, contrib namespace, authenticated metadata/content routes, service-account allowlist, mapping table and strict upload/path/range validation.
- Explicit OpenAPI HEAD incompatibility fixed; GET route safely handles HEAD.
- Strict `PDF_STORAGE_MODE=local|koha`, default local, no automatic fallback.
- Server-side OAuth cache, refresh deduplication and one upstream-401 retry.
- Metadata-only Koha shadows, OPAC resolution and Koha-backed catalogue search.
- Issue, My eBooks, return, expiry, revoke/restore, reader-session, protected proxy and progress code.
- PDF.js same-origin reader; institutional theme; session restoration/error separation.
- Koha-mode portal file/mapping administration hidden/disabled; explicit local rollback retained.

## Live tests passed

- Current read-only checks: Koha 26.05.01-1; Apache 2.4.68 active; plugins enabled; plugin source 0.1.2 installed; scoped Apache Content-Length trust setting present.
- Existing 2026-07-14 live report: protected full GET 200/30,097 bytes, HEAD 200, bounded range 206/1,024 bytes, invalid range 416, and unauthenticated 401 at the API boundary.
- Historical maintenance evidence: Biblio 1 mapped to Upload 2 and the upload remained private, permanent and `EBOOK_PDF` without copying/deleting the PDF.
- Caveat: today's credential-free route probes timed out and post-configuration Content-Length preservation was not independently demonstrated.

## Automated tests

Current Windows run on 2026-07-16: TypeScript PASS; Prisma schema validation PASS; **119 tests passed, 4 skipped, 0 failed across 13 files**; production build PASS with a nonfatal large PDF.js/frontend chunk warning. The four skips require an isolated `TEST_DATABASE_URL`. Plugin report: 7 files/85 assertions PASS on Debian; package SHA-256 `f60b7b022251a14185f2493d5a32bba23b95d215523344982e6199d5a8e8f659`.

## Current blocker

Continue Reading for loan `8b7262fc-6699-4c48-b663-172bd48451bf` is denied as `INVALID_MAPPING`/`LOAN_MAPPING_INVALID`. The exact cause—loan/eBook identity mismatch versus current Koha mapping metadata rejection—is **UNVERIFIED** because no database or credentialed API inspection was permitted.

## Other pending work

- Resolve current plugin-route timeout/API-health conflict.
- Complete credentialed metadata/GET/HEAD/206/416/denial and post-Apache Content-Length matrix.
- Apply the newest admin-audit migration in an isolated test DB and run four skipped tests.
- Complete positive mapped catalogue, issue, reader, progress, return/expiry/revoke and cross-account browser acceptance.
- Clear Prisma query-engine DLL lock and rerun generate before deployment.
- Consolidate/review the dirty worktree; perform accessibility, performance, security and operational validation.

## Current completion estimates

- Core implementation: 84%
- End-to-end acceptance: 55%
- Production readiness: 40%
- Overall: 68%

## Next exact action

Capture the exact failing endpoint/status and safe server error code, then read-only compare the loan's portal eBook/biblio identifiers with the plugin metadata result for that biblio. Identify the precise `INVALID_MAPPING` subtype before changing code or data.

## Important constraints

- no direct browser-to-Koha
- no second persistent PDF copy
- no silent local fallback
- no portal librarian file administration
- do not modify applied migrations
- keep local mode as explicit rollback

## Key files

- `server.ts`
- `server/koha/KohaClient.ts`
- `server/koha/KohaFileService.ts`
- `server/services/kohaShadowService.ts`
- `server/services/loanLifecycleService.ts`
- `server/services/readerSessionService.ts`
- `src/App.tsx`
- `src/api/portalApi.ts`
- `src/components/PdfReader.tsx`
- `prisma/schema.prisma`
- `READER_OPEN_FAILURE_DIAGNOSIS.md`
- `FRONTEND_SYNC_IMPLEMENTATION_REPORT.md`
- `KOHA_CATALOG_SEARCH_IMPLEMENTATION_REPORT.md`
- `D:\KohaPluginWorkspace\CONTENT_LENGTH_LIVE_REVIEW.md`
- `D:\KohaPluginWorkspace\koha-plugin-ebook-content\dist\koha-plugin-ebook-content-0.1.2.kpz`

## Latest known validation state

| Area | Status | Latest evidence |
|---|---|---|
| TypeScript / Prisma / build | PASS | Current 2026-07-16 run |
| Portal tests | PASS | 119 passed; 4 skipped |
| Plugin package/install | PASS | Hash verified; installed source 0.1.2 |
| Apache/plugin framework | PASS | Apache active; plugins enabled |
| Plack | PARTIAL | Currently stopped; Apache/CGI path is active |
| OAuth/protected API | PARTIAL | Historical protected calls passed; current probes timed out |
| Catalogue | PARTIAL | Automated pass; live transport produced zero mapped results |
| Issue/active loan | PARTIAL | Implemented/reported live history; not independently rerun |
| Continue Reading | BLOCKED | Current `INVALID_MAPPING` logs |
| PDF.js/progress | PENDING | Code/tests only; no accepted live browser run |
| Database migrations/tests | PARTIAL | New migration unapplied; 4 tests skipped |
| Production readiness | PENDING | Security/performance/operational acceptance incomplete |
