# My eBooks manual validation guide

Use a test environment with a real portal database and, when testing Koha mode,
the reviewed eBook-content plugin. Do not use production patron credentials in
screenshots or reports.

## Preparation

1. Run `npx prisma migrate status` and confirm the portal schema is current.
2. Start the portal with `PDF_STORAGE_MODE=local` or `PDF_STORAGE_MODE=koha`.
3. Sign in as a test patron and open `/my-ebooks`.
4. In browser developer tools, keep the Network panel open and preserve the log.
5. Confirm browser requests use only same-origin `/api/...` URLs and do not
   contain Koha hosts, storage paths, OAuth credentials, or reader tokens in a
   query string.

## Required lifecycle checks

### Empty and active states

1. With a patron that has no history, confirm the empty state is clear and the
   catalogue remains reachable.
2. Issue one mapped eBook from the catalogue.
3. Open My eBooks and confirm the title appears under Active loans with issue
   and due dates, remaining time, Read eBook, and Return eBook.
4. Reload `/my-ebooks`; confirm the same server-backed loan remains visible.
5. Open the reader and confirm progress restores by the backend-returned issue
   ID, not by biblio or eBook ID.

Expected API results:

- `GET /api/loans/my` returns `200` and only the signed-in patron's loans.
- `POST /api/secure/request-token` returns `200` for the active owned loan.
- `GET|HEAD /api/reader/{issueId}/document` succeeds with the in-memory bearer
  reader token and authenticated portal session.

### Early return and idempotency

1. Select Return eBook and verify the confirmation states that access ends
   immediately.
2. Confirm the loan moves to Returned loans without a full page refresh and its
   read/return actions disappear.
3. Repeat `POST /api/loans/{loanId}/return` with the same authenticated test
   session. It must return `200` with status `returned` and create no second
   transition.
4. Retry the old reader token, progress GET, and progress POST. Each must be
   denied; the PDF body must not be returned.

### Expiry

1. In an isolated test database, create or adjust a test issue so its due time
   is in the past. Do not alter a live library record.
2. Load My eBooks. Confirm it appears under Expired loans and is not readable.
3. Confirm token creation, stream, and progress calls are denied and associated
   reader sessions are revoked.
4. Repeat with `ISSUE_EXPIRY_JOB_ENABLED=false` to verify request-time expiry,
   then with the job enabled to verify background reconciliation.

### Invalid mapping/file

1. Use a test title whose Koha mapping is inactive/invalid, or whose protected
   local file is absent.
2. Confirm an otherwise current issue appears under Unavailable loans with no
   Read or Return actions presented as active access.
3. Restore the valid mapping/file and reload. Confirm the server reclassifies
   the still-current issue as active.

## Authorization and isolation

1. Sign in as patron A and record one of patron A's test loan IDs.
2. Sign in separately as patron B.
3. Confirm patron B's `GET /api/loans/my` never contains patron A's loan.
4. As patron B, attempt return, token, progress, and document requests using
   patron A's loan ID. All must be denied and no PDF bytes returned.
5. Without a portal session, confirm both My eBooks routes return `401`.
6. Confirm normalized loan JSON contains no patron identifier, filesystem path,
   storage key, access token, bearer token, service secret, or raw Koha payload.

## Storage-mode regression

Run the active/read/return checks once in each supported mode:

- `PDF_STORAGE_MODE=local`: the protected local PDF is streamed; Koha content
  is not used as a fallback.
- `PDF_STORAGE_MODE=koha`: metadata and content are obtained server-to-server;
  no local second PDF copy is created and no direct Koha URL reaches the browser.

## Responsive and accessibility check

At phone, tablet, and desktop widths, confirm cards do not overflow, controls
remain keyboard reachable, focus is visible, loading uses a status region,
failures use an alert region, and cover images are decorative when title text is
already present.

Record actual status codes and sanitized screenshots. Do not mark live Koha or
browser validation complete unless every applicable step was executed.
