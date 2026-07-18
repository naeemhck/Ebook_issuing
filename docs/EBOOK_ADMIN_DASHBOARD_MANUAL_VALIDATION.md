# eBook Administration Dashboard manual validation

Run these steps in an isolated test environment before production deployment.
Do not use production patron passwords, OAuth credentials, reader tokens, or PDF
content in screenshots or validation notes.

## 1. Database preparation

1. Back up the portal PostgreSQL database according to local policy.
2. Stop portal processes that may lock the generated Prisma engine on Windows.
3. Review `prisma/migrations/20260716090000_add_admin_loan_audit_actions/migration.sql`.
4. Run:

   ```powershell
   npx prisma migrate deploy
   npx prisma generate
   npx prisma migrate status
   ```

5. Confirm the migration adds only `ISSUE_VIEWED` and `ISSUE_RESTORED` to the
   existing `AuditAction` enum. It must not create or modify circulation records.

## 2. Librarian login and dashboard

1. Start the portal using the intended `PDF_STORAGE_MODE`.
2. Open `/admin/ebooks`.
3. Sign in with a test Koha staff account already authorized for this portal.
4. Confirm eBook Administration appears in the existing librarian navigation.
5. Confirm the overview displays active, expired, returned, and revoked totals.
6. Confirm the table displays only title, patron display/identifier, issue date,
   expiry date, normalized status, last-access time, and available actions.

Expected network behavior:

- `GET /api/admin/loans?page=1&limit=20` returns `200`.
- All calls are same-origin `/api/...` calls using the portal session cookie.
- No response contains OAuth material, reader tokens/hashes, passwords, session
  data, filesystem paths, storage keys, upload IDs, PDF URLs, or raw Koha data.

## 3. Search, filters, and pagination

1. Search by a known title and then by a known author.
2. Search by a permitted patron display name and test patron identifier.
3. Confirm typing is debounced and does not send one request per keystroke.
4. Select each status: active, expired, returned, and revoked.
5. Set issued-date and expiry-date boundaries and confirm results remain within
   the selected range.
6. With more than 20 matching records, use Previous and Next. Confirm the API
   receives the expected `page` and bounded `limit` values.
7. Enter an invalid date, control character, overlong search, or limit over 100
   directly through an API client. Confirm a safe `400 INVALID_INPUT` response.

## 4. Loan details

1. Select View for a test loan.
2. Confirm the panel shows book/patron display data, lifecycle dates, mapping
   validity, reader-session counts, access history, and librarian audit events.
3. Confirm it does not show a PDF path, storage location, token hash, raw reader
   session, internal service URL, or raw database object.
4. Confirm an `ISSUE_VIEWED` `AdminAuditLog` row exists with the staff username,
   affected issue, timestamp, and allowed result.
5. Request a syntactically invalid ID and an unknown valid UUID. Confirm safe
   `400` and `404` responses without stack or database details.

## 5. Revoke access

1. Open an active, unexpired test loan in a patron browser and obtain a reader
   session.
2. In the librarian dashboard, choose Revoke and accept the confirmation.
3. Confirm the loan becomes revoked and Restore becomes available only when its
   remaining business rules appear eligible.
4. Retry the old reader token, HEAD, GET, range GET, progress GET, and progress
   POST. Each must be denied and no PDF bytes returned.
5. Confirm all reader sessions for the issue have `revokedAt` populated.
6. Confirm one `ISSUE_REVOKED` access event and an allowed `ISSUE_REVOKED`
   admin audit row were created.
7. Repeat the revoke request. Confirm `200`, `idempotent=true`, no second access
   transition, and an audit row recording the repeated staff action.

## 6. Restore access

1. Restore a revoked, unreturned, unexpired test loan with an active eBook and
   valid backing mapping/file.
2. Confirm it becomes active, but previously revoked reader sessions remain
   revoked. The patron must request a fresh secure reader session.
3. Confirm the fresh token can open only the restored owned issue.
4. Confirm an allowed `ISSUE_RESTORED` admin audit row was created.
5. Attempt restore for each invalid case:

   - returned loan;
   - expired loan;
   - active/non-revoked loan;
   - missing/archived eBook;
   - invalid Koha mapping or missing protected local PDF;
   - malformed or missing loan ID.

6. Confirm each invalid restore returns a safe `404` or `409`, does not change
   the issue, does not reactivate old reader sessions, and records a denied audit
   result where a staff action reached the service.

## 7. Authorization and privacy

1. Without a session, request all four admin routes. Confirm `401`.
2. Sign in as a patron and repeat. Confirm `403` for list, detail, revoke, and
   restore before any loan lookup or mutation.
3. Confirm a librarian can access operational loan records but cannot derive or
   request any protected PDF through the admin endpoints.
4. Inspect list/detail/action JSON and the browser bundle for passwords, session
   records, OAuth credentials, bearer tokens, token hashes, paths, storage keys,
   plugin URLs, and raw Koha responses. None may be present.
5. Confirm UUIDs are validated and no sequential database identifier or hidden
   storage identifier is exposed as a loan ID.

## 8. Storage-mode and regression validation

Run list, detail, revoke, valid restore, invalid mapping, and reader denial in:

- `PDF_STORAGE_MODE=local`, using only protected local storage;
- `PDF_STORAGE_MODE=koha`, using server-to-server plugin metadata/content.

There must be no fallback between modes and no second PDF copy. Finally rerun
patron sign-in, catalogue search, issue, My eBooks, reader open, HEAD, 206, 416,
progress, early return, and returned/expired denial.

Record sanitized status codes and evidence. Do not claim live acceptance until
the migration, real database, both configured storage modes, and browser checks
have actually completed.
