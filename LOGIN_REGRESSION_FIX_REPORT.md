# Student Login Regression Fix Report

## 1. Root cause

The login form and authentication request were not broken:

- Both student login forms still submit through `handlePatronLogin`.
- Submission still calls `POST /api/auth/patron/login`.
- The payload remains `{ cardnumber, password }`.
- The API layer still sends `Content-Type: application/json` and `credentials: "include"`.
- A successful response is still confirmed with `GET /api/auth/me` before the patron is placed in React state.
- The button loading flag is reset in `finally`, so it cannot remain permanently disabled.

The frontend regression occurred after successful authentication. The synchronized UI changed the ordinary post-login route from the catalogue to the new Dashboard. Entering the Dashboard immediately invokes `fetchMyLoans()`. Its 401 branch unconditionally cleared `currentPatron`, changed the active view back to the catalogue, and displayed a session-expired login state. This allowed an auxiliary Dashboard request to overwrite a patron state that the login response and `/api/auth/me` had just verified.

In short:

`login success → /api/auth/me success → Dashboard → /api/loans/my 401 → currentPatron cleared`

The endpoint, credentials mode, request payload, session cookie policy, Koha authentication, and backend login controller were not changed.

## 2. Files changed

- `src/App.tsx`
- `src/api/portalApi.ts`
- `src/components/MyEbooks.tsx` (type-only JSX key compatibility found by the final TypeScript check)
- `LOGIN_REGRESSION_FIX_REPORT.md`

No backend file, Koha component, OAuth configuration, PDF-storage component, or Prisma file was changed for this fix.

## 3. Fix applied

### Patron-state guard

When the new Dashboard loan request receives HTTP 401, the frontend now confirms the authoritative session with `GET /api/auth/me` before changing authentication state.

- If `/api/auth/me` still confirms a patron, the student remains signed in and the Dashboard shows a retryable loan-loading error.
- If `/api/auth/me` confirms that the session is no longer valid, the frontend clears the patron and displays the session-expired sign-in state as before.

This preserves the existing security boundary: the browser does not bypass authentication, does not call Koha directly, and does not store a Koha or OAuth token.

### Safe diagnostics

Credential-safe browser diagnostics were added:

- `LOGIN_SUBMIT_STARTED`
- `LOGIN_RESPONSE_RECEIVED { status, ok }`
- `LOGIN_SUCCESS`
- `LOGIN_FAILURE { reason, status? }`
- `SESSION_RESTORE_STARTED`
- `SESSION_RESTORE_SUCCESS { authenticated, role }`
- `SESSION_RESTORE_FAILED { reason, status? }`

Passwords, request bodies, cookies, session identifiers, OAuth credentials, and tokens are never logged. These diagnostics should remain only until one reviewed live login attempt confirms the production path, after which they can be removed in a small follow-up.

## 4. Validation results

### Automated validation

- `npm test -- --run`: passed.
  - 13 test files passed.
  - 119 tests passed.
  - 4 database-dependent tests remained intentionally skipped.
  - Existing authentication tests confirmed successful login, session restoration, invalid-credential handling, logout, cookie attributes, and patron/admin separation.
- `npm run build`: passed.
  - Vite production frontend build succeeded.
  - The bundled Express server build succeeded.
  - The existing bundle-size advisory remains a non-blocking warning.
- `npm run lint`: passed (`tsc --noEmit`).

### Contract verification

- Login endpoint: unchanged (`/api/auth/patron/login`).
- Session endpoint: unchanged (`/api/auth/me`).
- Login payload: unchanged (`cardnumber`, `password`).
- Cookies: all portal API calls continue to use `credentials: "include"`.
- Redirect: successful ordinary login targets `/dashboard`; a valid Koha eBook destination remains on the eBook detail flow.
- No backend authentication logic was modified.

### Live manual verification status

A credential-based live browser test was not performed because no student password was supplied to this task, and passwords must not be requested, stored, or logged as part of diagnostics. The next safe live attempt should confirm this exact sequence in the browser console:

1. `LOGIN_SUBMIT_STARTED`
2. `LOGIN_RESPONSE_RECEIVED { status: 200, ok: true }`
3. `SESSION_RESTORE_STARTED`
4. `SESSION_RESTORE_SUCCESS { authenticated: true, role: "PATRON" }`
5. `LOGIN_SUCCESS`
6. Dashboard remains visible; Catalogue, My eBooks, and Reader can then be opened.

If the response status is not 200, `LOGIN_FAILURE` now identifies the safe reason and HTTP status without exposing credentials. That result would be backend/runtime evidence rather than a frontend routing failure.
