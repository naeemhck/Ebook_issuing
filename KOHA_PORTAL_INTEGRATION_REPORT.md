# Koha-backed portal integration report

Date: 2026-07-14  
Checkpoint branch: `v4-koha-backed-reader`  
Default storage mode: `local`

## Outcome

The portal now supports controlled Koha-backed student reading while preserving protected local storage as an explicit rollback mode. Koha remains authoritative for bibliographic records, PDF bytes, upload state, category, privacy, permanence, mapping, activation, replacement, integrity metadata, and service-account authorization. The portal remains authoritative for patron sessions, digital issues, ownership, expiry/return, reader tokens, progress, and student audit events.

No portal librarian mapping workflow was added. In Koha mode the existing portal inventory/upload UI is unavailable, creation/update/archive and PDF administration endpoints are disabled, and the browser never calls Koha directly. The implementation did not modify `D:\KohaPluginWorkspace`, the Koha server, the Koha database, or the mapped PDF.

## Inspection checkpoint

Before implementation, the following current paths were inspected:

- `.env.example`, `server/config.ts`: environment parsing and backend-only Koha credentials.
- `server/koha/KohaClient.ts`, `KohaClient.test.ts`, `kohaTypes.ts`, `kohaErrors.ts`: OAuth acquisition/cache, patron/librarian authentication, and error handling.
- `server/storage/PdfStorageService.ts`, `pdfValidation.ts`, `storageErrors.ts`: protected local storage and PDF validation.
- `server.ts`: upload/admin routes, issue creation, reader-token route, protected GET/HEAD/range route, progress/audit routes, middleware.
- `server/services/lendingService.ts`, `readerSessionService.ts`, `serializers.ts`: issue rules, ownership/expiry/token validation, safe response shapes.
- `server/repositories/ebookRepository.ts`, `reportRepository.ts`: local record lookup and reporting.
- `prisma/schema.prisma` and all existing migrations: `Ebook`, `EbookIssue`, `ReaderSession`, progress, events, and storage metadata.
- `src/App.tsx`, `src/components/PdfReader.tsx`, `src/types.ts`: librarian upload surface, OPAC query handling, issue/read workflow, PDF.js URL/header construction.
- `server.test.ts`, storage tests, Koha client tests, `package.json`: current automated coverage and commands.

The existing `Ebook.kohaBiblioId` and issue-to-eBook foreign key safely support a metadata-only shadow, so no stop condition was triggered. Existing issue ownership, expiry, return, reader-token, and progress logic was retained.

## Files created

- `server/koha/KohaFileService.ts`
- `server/koha/KohaFileService.test.ts`
- `server/config.test.ts`
- `server/services/kohaShadowService.ts`
- `prisma/migrations/20260714120000_add_koha_shadow_metadata/migration.sql`
- `scripts/validateKohaEbookContent.ts`
- `docs/KOHA_PORTAL_MANUAL_VALIDATION.md`
- `docs/KOHA_PORTAL_ROLLBACK.md`
- `KOHA_PORTAL_INTEGRATION_REPORT.md`

## Files changed for this integration

- `.env.example`
- `README.md`
- `prisma/schema.prisma`
- `server.ts`
- `server.test.ts`
- `server/config.ts`
- `server/koha/KohaClient.ts`
- `server/koha/KohaClient.test.ts`
- `server/koha/kohaErrors.ts`
- `server/koha/kohaTypes.ts`
- `server/services/serializers.ts`
- `src/App.tsx`
- `src/types.ts`

The worktree already contained uncommitted protected-reader/local-storage changes in other listed files when this task began; those were preserved rather than reset or rewritten.

## Configuration and OAuth behavior

`PDF_STORAGE_MODE` is strictly parsed as `local|koha` and defaults to `local`; unsupported values fail startup. Metadata/content/token paths, request timeout, allowed upload category, and refresh skew are typed backend settings. `.env.example` contains placeholders only and no `VITE_` secret.

`KohaClient` remains the single OAuth client. Tokens are stored only in process memory, respect `expires_in`, refresh before expiry using the configured skew, and share one in-flight refresh promise. `KohaFileService` clears a rejected cached token and retries exactly once after upstream 401. It does not log/return credentials or store tokens in PostgreSQL.

## Metadata and shadow synchronization

`KohaFileService.getMetadata()` requires HTTP 200 and validates matching positive biblio ID, positive upload ID/size, active mapping, `EBOOK_PDF`, private, permanent, `application/pdf`, nonempty title/filename, and a valid SHA-256 when supplied.

After successful validation, `syncKohaShadow()` automatically upserts the local row by `kohaBiblioId`, marks `source=KOHA`, refreshes safe title/upload/filename/MIME/size/hash caches and `kohaVerifiedAt`, and uses a non-path sentinel storage key. It stores no PDF/base64, Koha path, public/direct URL, token, or secret. No librarian portal action is involved.

Migration `20260714120000_add_koha_shadow_metadata` adds enum `EbookSource`, `ebooks.source`, `koha_upload_id_cache`, `koha_verified_at`, and a source index. It is additive and preserves current rows as `LOCAL`. It was applied successfully to the configured portal PostgreSQL database with `prisma migrate deploy`; no reset or destructive migration was used.

## Student, issue, and reader flow

Authenticated `GET /api/ebooks/access?biblioId=1` validates the positive ID, obtains authoritative metadata, syncs the shadow, and returns the existing safe eBook shape. The frontend accepts `biblioId` and legacy `biblio_id` OPAC parameters, resolves only after patron login, and never accepts upload ID/filename/path/URL.

Before issue creation in Koha mode, the backend reloads authoritative metadata, refreshes the shadow, then calls the unchanged serializable lending transaction. Existing duplicate, concurrency, department, duration, ownership, expiry, and return rules remain in force.

The protected reader route retains portal session plus bearer reader-token validation before Koha is contacted. It resolves the biblio only from the validated issue/shadow row, forwards one bounded CR/LF-free plugin-supported range, and streams the Web `ReadableStream` directly into Express without disk persistence or full buffering. It copies only approved representation headers and replaces cache/security headers locally. Hop-by-hop, cookie, authorization, and Koha-internal headers are never forwarded downstream. HEAD performs the same access/upstream checks and sends no body.

There is no automatic fallback: Koha-mode errors map to controlled portal 404/409/415/502/503/504 responses and never read local storage; local mode never invokes `KohaFileService` for document delivery.

## Portal librarian surface

When the backend reports Koha mode, the librarian inventory navigation and quick-create action are hidden and the full upload/register view is unreachable through normal UI state. Backend creation/update/archive, upload, file-status, and local storage health routes return controlled disabled responses in Koha mode. Legacy implementation and local files remain intact for explicit local rollback.

## Validation results

- `prisma format`: PASS.
- `prisma validate`: PASS.
- `prisma generate`: PASS.
- Portal migration deploy: PASS; additive shadow migration applied.
- TypeScript lint (`tsc --noEmit`): PASS.
- Automated tests: PASS, 5 files; 51 passed and 3 database-gated tests skipped.
- Production build: PASS. Existing PDF.js worker/chunk-size warning remains nonfatal.
- OAuth tests: acquisition, caching, concurrent deduplication, refresh skew, and one 401 retry PASS.
- Metadata policy tests: valid metadata accepted; public, temporary, wrong-category, inactive, wrong-MIME, and biblio-mismatch cases rejected.
- Mode tests: Koha-mode upload disabled before multipart processing; local route remains active; secret absent from config response.
- GET service contract: mocked 200 streaming response and length preservation PASS; live portal acceptance deferred.
- HEAD service contract: mocked upstream HEAD with no service body PASS; live portal acceptance deferred.
- 206: mocked upstream range/header preservation PASS; live portal acceptance deferred.
- 416: mocked safe status and `Content-Range` preservation PASS; live portal acceptance deferred.
- Authentication regression: anonymous/admin/patron separation, login/session/logout, spoofed issue identity, and secret non-exposure PASS.

The direct live service probe was attempted without printing secrets or PDF bytes. The sandboxed attempt correctly mapped connectivity failure to controlled `KOHA_UNAVAILABLE`; an approved external invocation produced no capturable output, so live GET/HEAD/206/416 results are not claimed here. Run the manual guide through the actual portal before switching the deployed default.

## Remaining deferred validation

- Full browser OPAC link -> login -> metadata -> issue -> PDF.js flow against biblio 1.
- Real portal GET, HEAD, 206, and 416 header/body-count verification.
- Returned/expired issue denial and wrong-patron denial against the migrated test database (three DB-gated tests remain skipped because `TEST_DATABASE_URL` was not selected as `DATABASE_URL`).
- Browser confirmation that only portal URLs appear and no OAuth/Koha URL is exposed.
- Confirm no new local file during real Koha streaming and bounded memory under larger requests.
- Managed production ingress validation if a proxy or HTTP/2/TLS layer is added.

## Switch and rollback

Development switch after manual approval:

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

Exact rollback:

```powershell
$env:PDF_STORAGE_MODE = "local"
npm.cmd run dev
```

Do not change the default to Koha until the deferred live portal/browser checks pass.
