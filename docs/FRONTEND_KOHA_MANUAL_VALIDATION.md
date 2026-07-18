# Frontend Koha manual validation

Live browser validation is required before declaring frontend synchronization complete. Use only the existing synthetic mapping for biblio 1/upload 2.

## Start

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

Open the portal URL shown by the server with `/ebooks/access?biblioId=1`. Do not place Koha URLs or OAuth values in the browser environment.

## Workflow

1. With no portal session, confirm the student login view appears after session restoration, no "Session check failed" alert appears, and the address remains `/ebooks/access?biblioId=1`.
2. Sign in as the approved test patron. Confirm the same internal destination remains and the UI shows “Resolving eBook.”
3. Confirm safe title, author/cache fields, biblio ID, lending period, and availability render. No upload ID, filename/path, hash, Koha URL, or OAuth value should render.
4. Confirm “Issue eBook” submits once and the backend-provided expiry is shown.
5. Reload the page. Confirm the ACTIVE issue becomes “Continue Reading.”
6. Open the reader. In DevTools, confirm token creation uses `/api/secure/request-token` and PDF.js uses only `/api/reader/{issueId}/document` with portal cookies and the portal reader bearer token.
7. Confirm PDF.js receives full/HEAD/range behavior as applicable: 200, 206, `Content-Range`, `Content-Length`, and `Accept-Ranges`. Confirm the complete PDF is not manually converted to a frontend Blob/object URL.
8. Navigate several pages, wait at least 30 seconds, close the reader, reopen it, and confirm saved-page restoration. A progress failure must not blank the PDF.
9. Return the issue after confirmation. Confirm reader state closes, token state is cleared, and Continue Reading disappears.
10. Attempt the old document request after return; confirm denial and no retry loop. Repeat for an expired issue.
11. Sign in as another patron and confirm the first patron's issue/token cannot be used.
12. Test `biblioId=abc`, an unmapped positive ID, mapping-unavailable, Koha offline, and timeout cases. Confirm safe 400/404/409/503/504 UI messages and no local fallback.
13. Sign in as librarian. Confirm eBook inventory/upload navigation never flashes or appears in Koha mode, while unrelated dashboard, circulation, reports, and configuration diagnostics remain.

## Login/content-service separation

1. With no biblio query, load the signed-out page and confirm the browser requests `/api/auth/me` but does not request `/api/ebooks/access`.
2. Submit invalid patron credentials. Confirm the form says “Username/card number or password is incorrect.” and does not show a content-service message.
3. Simulate a 500/503 specifically on `/api/auth/patron/login`. Confirm the form says “We could not sign you in. Please try again.”
4. Sign in successfully, then make `/api/ebooks` or `/api/ebooks/access?biblioId=1` return 503. Confirm the authenticated header and Logout remain present, the failure appears only in the catalogue/content area, and Retry is available.
5. Restore the content service and select Retry. Confirm one safe GET is made and the catalogue/content state recovers without another login.
6. For an OPAC URL, confirm the full internal biblio destination survives login and metadata resolution begins only after `/api/auth/me` confirms the saved patron session.
7. Confirm no browser request targets `192.168.133.129:8080` and no OAuth token/client credential appears in request data, storage, console, or rendered content.

## DevTools prohibited data

The Network, Console, Sources, Application, Local Storage, Session Storage, IndexedDB, cookies, and rendered DOM must not contain:

- direct Koha plugin content URLs;
- `192.168.133.129:8080` content requests;
- Koha OAuth bearer token, client ID, or client secret;
- Koha upload path or mapping controls;
- a frontend-created persistent PDF.

Record browser name/version, exact portal URL, statuses/headers, screenshots of safe states, and any deferred step. Do not claim this validation passed unless the browser workflow was actually completed.

## Session-restoration regression checks

Run these in both `PDF_STORAGE_MODE=koha` and `PDF_STORAGE_MODE=local`; the outcome must be identical:

1. Start signed out under the development build with React Strict Mode enabled. Confirm cleanup cancellation does not render a session failure and exactly one settled restoration determines the UI.
2. Sign in with the approved test patron, reload, and confirm the authenticated session restores without another login.
3. Sign out, reload, and confirm the anonymous login state returns.
4. Temporarily simulate or intercept `/api/auth/me` responses without changing the live server: 401 must show anonymous state; 500, network failure, and malformed 200 must show the retryable session-failure state.
5. Restore normal networking and select Retry. Confirm a fresh `/api/auth/me` succeeds and the stale error disappears.
6. Confirm the request is same-origin `/api/auth/me`, includes cookies, and no secret or bearer token is printed or persisted.

Automated coverage for these response contracts lives in `src/api/portalApi.test.ts`; rendered Strict Mode behavior still requires this browser check because the project has no DOM test harness.

## Continue Reading regression checks

1. Use the known mapped Koha eBook and issue it. Confirm the response is 201, “Active License Found” uses the returned digital issue ID, and no earlier unavailable/error banner remains.
2. Select Continue Reading twice rapidly. Confirm only one active request is submitted and the button displays “Opening reader...” while disabled.
3. Confirm `GET /api/issues/check-active?ebook_id={portalEbookId}` returns the authoritative active digital issue.
4. Confirm `POST /api/secure/request-token` sends `{issue_id: digitalIssueId, ebook_id: portalEbookId}`, includes the portal cookie, and returns 200 with the same issue ID and a reader token. Do not record the token or cookie.
5. For an older shadow with a valid Koha biblio reference but stale source classification, confirm the portal safely revalidates and synchronizes the shadow through application logic; do not edit the database manually.
6. Confirm successful session creation opens the reader and PDF.js requests only `GET /api/reader/{digitalIssueId}/document`. Confirm the reader token is in the Authorization header and absent from the URL and browser storage.
7. Confirm the initial document request returns 200 or 206 and subsequent ranges return 206 with correct range headers. Exercise a 416 and confirm it remains reader-scoped.
8. Intercept reader-session responses 401, 403, 404, 409, 502, 503, and 504. Confirm each safe reader-specific message, no catalogue-wide unavailable replacement, and no simultaneous issue-success banner. A non-401 failure must preserve the active issue.
9. Navigate pages, save progress, close, refresh, and resume. Confirm the same digital issue ID is used and saved progress is restored.
10. Return the issue and confirm the old token/document route is denied. Repeat with an expired issue and a different patron; both must remain denied.
