# Continue Reading failure diagnosis

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`

## Reproduction status

The in-app browser connection could not be initialized in this session, so no browser Network capture or credentialed click-through is claimed. The failure was reproduced deterministically from the current active-issue data and the exact route guard that handles the Continue Reading request.

The current database contains one active, unexpired issue whose `ebookId` correctly matches its linked eBook. The linked eBook has a valid positive `kohaBiblioId`, but its source is still `LOCAL`.

No student identity, session cookie, token, credential, database URL, or internal storage path was printed during diagnosis.

## Exact failed request

- Frontend handler: `startReadingEbook` in `src/App.tsx`.
- The handler first calls `GET /api/issues/check-active?ebook_id=<portal-ebook-id>` and stores the authoritative returned issue.
- It then calls `POST /api/secure/request-token` with JSON `{ "issue_id": <digital-issue-id>, "ebook_id": <portal-ebook-id> }`.
- The shared portal request helper sends `credentials: "include"`.
- For the current issue, the Koha-mode guard sees `issue.ebook.source !== "KOHA"` and returns HTTP 404 with the safe body `{ "error": { "code": "PDF_NOT_AVAILABLE", "message": "No Koha-backed PDF is available." } }`.

## Root cause

The issue itself is authoritative, active, owned, and unexpired, and it points to the expected portal eBook row. The identifier mismatch is not between the digital issue ID and biblio ID. The defect is stale shadow classification: the linked eBook has a valid Koha biblio reference but retains the legacy/default `LOCAL` source value.

The reader-session route rejects this stale classification before calling the established Koha metadata service. It does not use the available biblio reference to revalidate and resynchronize the shadow through `syncKohaShadow`, although catalogue selection and issue creation already use that service.

## Resulting frontend state

`portalApi.safeMessage` maps every 404 response to “This eBook is not currently available.” `startReadingEbook` stores that text in `readerError`. The successful issue message remains in `loanStatusMsg`, so both messages render near the active-loan actions even though they refer to separate requests. This makes a reader-session setup failure look like a catalogue availability failure.

## Security and content effects

- The issue remains ACTIVE.
- No reader token is created because the route returns before `createReaderSession`.
- No Koha metadata or PDF content request is made because the source guard returns first.
- Navigation to the PDF.js reader does not occur.
- No protected document URL is constructed by PDF.js for this failed attempt.

## Intended correction

In Koha mode, the reader-session route should require a valid `kohaBiblioId`, revalidate it through `KohaFileService.getMetadata`, repair the metadata-only shadow through the existing `syncKohaShadow` service, verify that the synchronized row is the issue's eBook, and only then create the existing reader session. Reader-token, ownership, status, expiry, and range rules remain unchanged.

The frontend should use reader-session-specific error mapping, clear stale action banners when a new reader-open action begins, prevent repeated submissions, and preserve the authoritative active issue when reader-session creation fails.

## Runtime limitation

Exact browser request timing, a positive reader token response, PDF.js navigation, GET/206 behavior, progress restoration, return denial, and wrong-patron denial still require the credentialed browser workflow after implementation.

## Implemented files and validation

Changed files:

- `server.ts`
- `src/App.tsx`
- `src/api/portalApi.ts`
- `src/api/portalApi.test.ts`
- `src/institutionalTheme.contract.test.ts`
- `FRONTEND_SYNC_IMPLEMENTATION_REPORT.md`
- `docs/FRONTEND_KOHA_MANUAL_VALIDATION.md`

Added coverage verifies the exact reader-session endpoint/body and included credentials, route-specific 404/409/503 messages, authoritative returned issue-ID validation, stale-banner clearing, repeated-click prevention, and preservation of active issue state on reader failures.

Validation: TypeScript passed; Prisma schema validation passed; 94 tests passed with 3 database-gated tests skipped; production build passed with the existing non-fatal chunk-size advisory. Browser validation remains pending and completion is not claimed.
