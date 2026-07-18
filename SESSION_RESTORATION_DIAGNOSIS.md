# Session restoration diagnosis

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`

## Exact failed request

The frontend restoration effect calls:

- URL: `/api/auth/me` (relative portal API URL)
- Method: `GET`
- Credentials: `include`
- Abort support: an `AbortController.signal` is passed
- Expected backend route: `app.get("/api/auth/me", ...)` in `server.ts`

Safe live reproduction against the process already listening on port 3000:

```text
URL: http://localhost:3000/api/auth/me
Method: GET
Status: 200
Content-Type: application/json; charset=utf-8
Body: {"authenticated":false,"user":null}
```

No cookie value, password, OAuth secret/token, or database credential was printed.

## Runtime architecture

`npm.cmd run dev` runs `tsx server.ts`, not standalone Vite. Express starts first and, in development, embeds Vite in middleware mode on the same origin. A Vite `/api` proxy is therefore neither configured nor required. The browser's relative `/api/auth/me` reaches Express directly.

An already running Express/Vite process owned port 3000 and Vite HMR owned 24678 during diagnosis. Attempting a second development process correctly failed with `EADDRINUSE`; the existing port-3000 process returned the healthy session response above.

## Backend contract and session store

- No session: HTTP 200 `{authenticated:false,user:null}`.
- Valid patron session: HTTP 200 `{authenticated:true,user:{role:"PATRON",...safe patron fields}}`.
- Valid librarian session: HTTP 200 `{authenticated:true,user:{role:"LIBRARIAN",username}}`.
- `/api/auth/me` does not require Koha OAuth or PDF metadata and is independent of `PDF_STORAGE_MODE`.
- PostgreSQL pool/store initialization occurs before session middleware; session middleware is mounted before auth routes.
- `connect-pg-simple` uses the configured `portal_sessions` table with `createTableIfMissing:false`.
- Development cookies are HTTP-only, `SameSite=Lax`, `Secure=false`; production uses `Secure=true`.

The direct 200 response proves this observed failure is not a database-store startup error, missing route, CORS error, Vite proxy error, Koha failure, PDF mode issue, or response-shape mismatch.

## Exact root cause

The frontend synchronization introduced this restoration effect behavior:

1. Create `AbortController`.
2. Start `portalApi.session(signal)`.
3. Treat every rejection as infrastructure failure and call `setSessionError(...)`.
4. Abort in effect cleanup.

React 19 development Strict Mode intentionally mounts, cleans up, and re-runs effects to find unsafe side effects. The first cleanup aborts the first fetch. That expected `AbortError` enters the generic catch and sets the visible “Session check failed” state. The second request succeeds with the correct anonymous 200 response, but the success handler does not clear the stale error. The UI therefore renders the fatal error even though restoration succeeded.

## Narrow correction

- Treat an effect-cleanup abort as cancellation, not session infrastructure failure.
- Clear stale session error when a later restoration request succeeds.
- Validate the successful session response shape.
- Interpret HTTP 401 from the session endpoint as ordinary unauthenticated state for compatibility with an expired-session variant, while preserving other status codes as genuine failure.
- Keep network failure, malformed 200, and backend 5xx as retryable restoration errors.

No authentication, cookie, backend route, session-store, Koha, PDF, issue, or reader behavior needs to change.

## Implemented frontend correction

- `src/App.tsx` ignores cleanup `AbortError` rejections, clears a stale restoration error on success, explicitly clears both authenticated identities for an anonymous response, and does not let an aborted effect mark restoration complete.
- `src/api/portalApi.ts` validates the session response, treats 401 as anonymous compatibility behavior, preserves 5xx/network failures, and exports the abort classifier used by the effect.
- Retry remains an explicit reload, which creates a fresh request; no automatic retry loop was introduced.

The correction is frontend-only and is independent of `PDF_STORAGE_MODE`, so local and Koha-backed storage use the same restoration path.

## Regression tests and validation

`src/api/portalApi.test.ts` covers anonymous 200, compatibility 401, authenticated restoration, backend 500, network failure, malformed success, cleanup abort, explicit retry, relative routing, and `credentials: include`.

- `npm.cmd run lint`: PASS.
- `npm.cmd test`: PASS, 69 passed and 3 database-gated tests skipped.
- `npm.cmd run build`: PASS; the pre-existing PDF.js chunk-size warning remains nonfatal.
- Safe live `GET http://localhost:3000/api/auth/me`: PASS, HTTP 200 anonymous JSON.
- In-app browser smoke: BLOCKED before navigation because the browser-control runtime failed to initialize with `Cannot redefine property: process`, including after a clean runtime reset. No browser UI result is claimed.

## Scope confirmation

No server route, session middleware, database/schema/migration, Koha plugin, Koha server, mapping, PDF, OAuth credential, service account, reader security, issue, return, or progress implementation was changed.
