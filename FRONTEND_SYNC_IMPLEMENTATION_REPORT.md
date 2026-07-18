# Frontend synchronization implementation report

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`  
Backend behavior changed: no

## Result

The React frontend now coordinates the implemented backend student workflow through relative portal API routes. It preserves an OPAC destination through login, resolves the biblio only after an authenticated patron session exists, renders only the approved eBook serializer, issues and returns through the established contracts, refreshes ACTIVE status before reader-token creation, and keeps PDF.js on `/api/reader/:issueId/document` with the portal reader token in component memory.

Koha-mode librarian eBook administration remains absent. The frontend waits for the authenticated backend capability response before rendering local-only inventory navigation, preventing an upload UI flash. No mapping, upload ID, replacement, privacy/permanence, plugin configuration, or OAuth service-account UI was added.

## Backend routes inspected

- `GET /api/auth/me`
- `POST /api/auth/patron/login`
- `POST /api/auth/librarian/login`
- `POST /api/auth/logout`
- `GET /api/ebooks/access?biblioId=`
- `GET /api/ebooks`
- `GET /api/issues/check-active?ebook_id=`
- `POST /api/issues`
- `POST /api/issues/:id/return`
- `POST /api/secure/request-token`
- `GET|HEAD /api/reader/:issueId/document`
- `GET /api/issues/:issueId/progress`
- `POST /api/reading-history`
- `GET /api/admin/config/status`

Also inspected: `server/config.ts`, `server/koha/KohaClient.ts`, `KohaFileService.ts`, Koha types/errors, shadow service, serializers, lending/reader-session services, middleware, and relevant backend tests.

## Frontend and documentation inspected

- `src/App.tsx`
- `src/types.ts`
- `src/components/PdfReader.tsx`
- existing session restoration, login, detail, issue, reader, progress, return, and librarian UI embedded in `App.tsx`
- `KOHA_PORTAL_INTEGRATION_REPORT.md`
- `docs/KOHA_PORTAL_MANUAL_VALIDATION.md`
- `docs/KOHA_PORTAL_ROLLBACK.md`
- `README.md`
- `.env.example`

## Frontend files created

- `src/api/portalApi.ts`
- `src/api/portalApi.test.ts`
- `src/components/readerContract.ts`
- `src/components/PdfReader.contract.test.ts`
- `FRONTEND_BACKEND_CONTRACT_MATRIX.md`
- `FRONTEND_SYNC_IMPLEMENTATION_REPORT.md`
- `docs/FRONTEND_KOHA_MANUAL_VALIDATION.md`
- `docs/FRONTEND_KOHA_ROLLBACK.md`

## Frontend files modified

- `src/App.tsx`
- `src/types.ts`
- `src/components/PdfReader.tsx`

No backend, Prisma migration, Koha plugin workspace, Koha server, mapping, upload, or Koha database file was modified for this frontend task.

## API layer and errors

`portalApi.ts` centralizes relative `/api/` requests, `credentials: include`, JSON/no-content parsing, AbortSignal support, safe `ApiError` status/code/message handling, and typed contracts. It rejects non-relative/direct URLs. Issue and return POSTs are never retried. PDF responses remain exclusively under PDF.js and are never parsed as JSON or manually buffered into Blob/object URLs.

Safe status messages cover 401, 403, 404, 409, 415, 502, 503, and 504 without exposing Koha hostname, plugin path, OAuth terminology, stack traces, SQL, or filesystem paths. A 416 remains reader-scoped.

## Authentication and OPAC entry

Protected student content waits for `/api/auth/me` to finish. Session failure is distinct from unauthenticated state and provides a retry. `/ebooks/access?biblioId=1` and legacy `?biblio_id=1` are parsed as positive integers for UX only. The complete internal path/query remains in browser history across login; external and scheme-relative destinations are rejected. After the verified session exists, the frontend calls only `/api/ebooks/access?biblioId=1` and shows resolving, available, unavailable, integration-unavailable, and timeout states.

The backend serializer does not approve filename/file-size output, so the frontend correctly renders title/cache fields, biblio ID, policy, and availability only. It never accepts or sends upload ID, filename, path, URL, MIME, or hash.

## Issue, reader, progress, return, and expiry

Issue creation uses `{ebook_id}` and disables the action while pending. State updates only after the backend response and displays the returned expiry. Existing ACTIVE issues show Continue Reading and Return eBook. Before reader opening, the frontend refreshes active status and then requests the established reader session. The token remains React memory-only and is cleared on logout, return, and access-ended reader errors.

PDF.js continues network/range loading from the relative portal reader URL with `withCredentials` and `Authorization: Bearer {portal reader token}`. It does not fetch Koha directly or buffer a full Blob. Reader errors are categorized into access-ended, unavailable/invalid content, integration/network, and unrecoverable range states. Access-ended state stops the reader and returns to safe detail state.

Progress loads before reader open but failure does not block PDF rendering. Page values are clamped after PDF page count is known. Elapsed time is sent every 30 seconds and the pending remainder is flushed on reader exit; sent elapsed time is reset to avoid duplicate accumulation.

Successful return requires confirmation, disables repeated submission, clears reader/token state immediately, and shows returned status. After reload, the backend active-issue route reports only whether an ACTIVE issue exists; it does not expose historical RETURNED/EXPIRED rows. The frontend therefore does not invent historical status and treats the reloaded state as eligible/no active issue.

## Storage-mode-aware librarian UI

The existing authenticated staff config response is the only capability source. Inventory/upload navigation, quick-create, and catalog content render only after configuration is loaded and only for `pdfStorageMode=local`. In Koha mode they are absent and an existing catalog state is redirected to the unrelated dashboard. There is no frontend mode selector.

## Security confirmations

- No librarian mapping UI was added.
- No direct Koha request exists in frontend code.
- No Koha URL, OAuth client ID/secret, or OAuth bearer token is exposed through Vite.
- No `VITE_` Koha/storage variable was added.
- Reader tokens are not stored in localStorage, sessionStorage, IndexedDB, URL parameters, or frontend-managed cookies.
- No automatic Koha/local fallback was added.

## Automated validation

- Contract matrix created before frontend implementation.
- TypeScript lint (`tsc --noEmit`): PASS.
- Tests: PASS, 7 files; 61 passed and 3 database-gated tests skipped.
- Frontend contract coverage includes relative-only API paths, credentials, AbortSignal-compatible calls, safe status mapping, open-redirect rejection, no automatic POST retry, portal-only reader source, reader bearer header, and no Blob/object-URL buffering.
- Production build: PASS. The existing nonfatal PDF.js worker/chunk-size warning remains.
- Koha-mode boot smoke check: PASS in production mode on temporary port 3100; `/api/health` returned database connected with `storageMode: koha` and `storage: koha`. The normal development port 3000 and Vite HMR port were already occupied by another process, so no second development server was started there.
- Existing database-gated backend tests remain environment-dependent and are not altered.

## Live browser validation

Deferred. No browser workflow has been run during this task, so OPAC login restoration, real issue/reader/range behavior, return/expiry/wrong-patron denial, DevTools secret inspection, and live Koha failure UX are not claimed passed. Follow `docs/FRONTEND_KOHA_MANUAL_VALIDATION.md`.

## Known limitations

- The current project has Vitest but no React DOM testing library/jsdom setup. API, redirect, safe-error, and reader source contracts are covered with unit/contract tests; complete rendered interaction coverage remains a browser/manual task unless a reviewed DOM test harness is added later.
- `GET /api/issues/check-active` exposes ACTIVE only; historical returned/expired display after reload is unavailable without a separate backend contract. No backend change was made.
- The existing PDF.js worker keeps the known large production chunk warning.

## Commands

Koha mode:

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

## Session-restoration correction (2026-07-14)

The development-only fatal "Session check failed" state was traced to React 19 Strict Mode cleanup aborting the first restoration request. The effect treated that expected `AbortError` as an infrastructure failure, and the successful second request did not clear the stale error. The backend `/api/auth/me` contract was healthy (live HTTP 200 with `{authenticated:false,user:null}`), so no backend, session-store, Koha, or PDF change was required.

The frontend now ignores cleanup aborts, clears stale errors after successful restoration, validates the response contract, treats a compatibility 401 as anonymous, and keeps 5xx/network/malformed responses as explicit retryable failures. Session API tests cover anonymous, authenticated, 401, 500, network, malformed, abort, and retry behavior.

Validation after correction: TypeScript PASS; full suite PASS (69 passed, 3 database-gated skipped); production build PASS. Live browser validation remains deferred because the available browser-control runtime failed before navigation with `Cannot redefine property: process`; see `SESSION_RESTORATION_DIAGNOSIS.md` and the manual checklist.

Local rollback:

```powershell
$env:PDF_STORAGE_MODE = "local"
npm.cmd run dev
```

## Continue Reading correction (2026-07-14)

The current active issue was confirmed active, unexpired, and linked to the correct portal eBook ID. Its metadata-only eBook row had a positive Koha biblio reference but retained the stale `LOCAL` source classification. In Koha mode, `POST /api/secure/request-token` therefore returned 404 `PDF_NOT_AVAILABLE` before metadata validation, reader-token creation, Koha content access, or reader navigation.

The reader-session route now requires the stored biblio reference, validates it through `KohaFileService`, synchronizes the same shadow through the existing `syncKohaShadow` service, verifies that the synchronized row remains the issue's eBook, and then calls the unchanged reader-session service. No manual database update, migration, plugin change, local fallback, token-rule change, ownership change, range-parser change, or direct browser-to-Koha access was introduced.

The frontend now clears stale issue/action banners when Continue Reading begins, blocks repeated opens, uses the authoritative active issue ID, validates the returned reader-session issue ID, prefers the serializer's `readerToken` while retaining current compatibility, keeps the token in React memory, and uses reader-specific safe messages. A reader-session failure no longer deletes the active issue; only an actual portal-session 401 signs the user out.

Validation after correction: TypeScript PASS; Prisma schema PASS; full suite PASS (94 passed, 3 database-gated skipped); production build PASS. The browser runtime could not initialize (`Cannot redefine property: process`), so credentialed token creation, PDF.js GET/206, progress/resume, return/expiry/wrong-patron denial, and Network inspection remain pending. See `READER_OPEN_FAILURE_DIAGNOSIS.md` and the updated checklist.

## Authentication/content-service error separation (2026-07-14)

The login-page content-service message was traced to route-agnostic HTTP-status mapping in `src/api/portalApi.ts`. Every 503 was labelled as a content-service outage, including a 503 returned by `POST /api/auth/patron/login` for patron-authentication or session-persistence failure. The ordinary signed-out page does not call KohaFileService, and OPAC metadata resolution remains gated on an authenticated patron.

Login now uses a dedicated safe mapper: invalid credentials produce “Username/card number or password is incorrect.” and authentication/session 5xx failures produce “We could not sign you in. Please try again.” Content-dependent requests retain the library-content messages. Catalogue availability has independent `unknown`, `checking`, `available`, and `unavailable` state; a catalogue failure does not clear the patron session and provides an explicit idempotent Retry action.

Sanitized live checks confirmed `/api/auth/me` returns an ordinary anonymous 200, a signed-out `/api/ebooks/access?biblioId=1` request is stopped with 401 before KohaFileService, and the Windows host can reach Koha port 8080. A real patron login and browser Network-tab validation remain pending because no live credential/browser-control session was available. Full evidence is in `CONTENT_SERVICE_LOGIN_DIAGNOSIS.md`.
