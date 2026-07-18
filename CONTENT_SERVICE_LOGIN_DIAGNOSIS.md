# Content-service/login integration diagnosis

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`

## Exact failed request and controlled reproduction

The visible login-form message is reproducible when the student login request fails with HTTP 503:

- URL: `/api/auth/patron/login`
- Method: `POST`
- Status: `503`
- Safe representative body: `{"error":{"code":"KOHA_UNAVAILABLE","message":"Koha is unavailable."}}` or `{"error":{"code":"SESSION_STORE_ERROR","message":"Authentication succeeded, but the portal could not create a login session."}}`
- Visible result before the correction: “The library content service is temporarily unavailable.”

The reproduction uses the frontend API contract with a mocked 503 response; it does not print or retain submitted credentials. The same misclassification occurs for any 503 returned by the login route because `src/api/portalApi.ts` maps status alone, without considering the route or backend error code.

## Live sanitized observations

- `GET http://localhost:3000/api/auth/me`: HTTP 200, `{"authenticated":false,"user":null}`.
- `GET http://localhost:3000/api/ebooks/access?biblioId=1` while signed out: HTTP 401, normal authentication-required JSON. KohaFileService was not invoked because the route guard rejected the request first.
- Windows TCP connectivity to `192.168.133.129:8080`: reachable.
- No live patron credential was supplied, so a real login POST and its session cookie were not inspected in this run.

These observations exclude a missing frontend route, Vite proxy requirement, backend startup failure, and unconditional signed-out Koha metadata request. They do not prove that the user's particular 503 came from patron lookup, password validation, or session persistence; that distinction requires the sanitized response code from the user's real login attempt.

## Timing and request flow

With no OPAC biblio destination, the signed-out page runs only session restoration. It does not call `/api/ebooks/access` or KohaFileService.

On form submission:

1. `POST /api/auth/patron/login` authenticates the patron and saves the portal session.
2. On success only, `GET /api/auth/me` verifies persistence.
3. Only after authenticated state exists does catalogue initialization run.
4. `/api/ebooks/access?biblioId=...` runs only when the URL contains a valid OPAC biblio destination and a patron session exists.

Thus a content endpoint is not unnecessarily invoked by the ordinary login page. The confirmed defect is that an authentication-route 503 is labelled as content-service unavailability.

## Root cause

`src/api/portalApi.ts` contains one global `messages` table keyed only by HTTP status. Its 503 entry is the content-service wording. `requestJson()` creates every `ApiError` using that table, and `handlePatronLogin()` then calls the same global `safeMessage()` function. Backend error codes such as `INVALID_CREDENTIALS`, `SESSION_STORE_ERROR`, and `KOHA_UNAVAILABLE` are preserved on the exception but ignored by the presentation mapping.

The responsible frontend components are:

- `requestJson()` and `safeMessage()` in `src/api/portalApi.ts`.
- The catch branch in `handlePatronLogin()` in `src/App.tsx`.

KohaFileService is not responsible for the ordinary signed-out request flow. It is invoked only by content-dependent backend routes. A real KohaFileService failure was not observed in the signed-out live request.

## Environment validation

Configuration names are defined by `server/config.ts`, and dotenv is loaded through `import "dotenv/config"`. With `npm run dev` (`tsx server.ts`) from `D:\Library_project`, dotenv reads `D:\Library_project\.env`.

Sanitized `.env` status:

| Setting | Status | Note |
|---|---|---|
| `PDF_STORAGE_MODE` | missing | Valid default is `local`; set to `koha` in the launching process for Koha-backed content |
| `KOHA_API_URL` | configured | Backend-only |
| `KOHA_OAUTH_TOKEN_PATH` | missing | Valid default: `/oauth/token` |
| `KOHA_EBOOK_METADATA_PATH` | missing | Valid default supplied by schema |
| `KOHA_EBOOK_CONTENT_PATH` | missing | Valid default supplied by schema |
| `KOHA_CLIENT_ID` | configured | Backend-only |
| `KOHA_CLIENT_SECRET` | configured | Backend-only |
| `KOHA_FILE_REQUEST_TIMEOUT_MS` | missing | Valid default: 30000 ms |

No Koha/OAuth secret uses a `VITE_` prefix. Secret values were not printed. The currently running process may have inherited overrides not present in `.env`; Windows does not expose another process's full environment through the checks used here.

## Correction demonstrated by the diagnosis

- Add route-specific login error mapping based on backend error code and status.
- Keep generic content messages for content-dependent requests.
- Track catalogue/content availability independently from session and login errors.
- Never clear an authenticated patron merely because catalogue/content loading fails.
- Keep OPAC metadata resolution gated on authenticated state.

No backend route, Koha plugin/database/mapping, Prisma migration, PDF proxy, reader token, issue ownership check, or local PDF file needs modification.

## Implemented files and validation

Changed for this correction:

- `src/api/portalApi.ts`
- `src/App.tsx`
- `src/api/portalApi.test.ts`
- `src/institutionalTheme.contract.test.ts`
- `FRONTEND_SYNC_IMPLEMENTATION_REPORT.md`
- `docs/FRONTEND_KOHA_MANUAL_VALIDATION.md`
- this diagnosis

Results:

- `npx tsc --noEmit`: PASS.
- `npm test`: PASS, 79 passed and 3 database-gated tests skipped.
- `npm run build`: PASS; the existing large-chunk warning remains non-fatal.
- Koha-mode temporary-port boot: PASS on port 3101. `GET /api/auth/me` returned an anonymous 200; the page returned 200 and its HTML contained no direct Koha IP.
- Browser result: not run. Browser UI/Network-tab control was unavailable, and no real patron credential was supplied. Valid live login, cookie creation, post-login biblio resolution, outage/retry rendering, and browser OAuth/direct-Koha inspection remain manual limitations.
