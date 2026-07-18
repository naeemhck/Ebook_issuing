# eBook Administration Dashboard diagnosis

Date: 2026-07-16  
Workspace: `D:\Library_project`

## Architecture inspected

### Librarian authentication and authorization

- Librarians authenticate through the existing `POST /api/auth/librarian/login`
  route using Koha staff credentials.
- The authenticated identity is stored only in the server-side Express session
  as `{ role: "LIBRARIAN", username }`.
- `requireLibrarian` already returns `401` for no session and `403` for a patron
  session. The dashboard must reuse this middleware on every admin loan route.
- The browser uses the existing HTTP-only portal session cookie and same-origin
  `/api/...` calls. No new authentication or token mechanism is needed.

### Loan and reader data

- `EbookIssue` is the authoritative portal digital-loan record in both local
  and Koha storage modes. It already stores issue, expiry, return, revocation,
  patron snapshot, and lifecycle state.
- `ReaderSession` stores issue-bound session expiry, revocation, and last
  activity. Token hashes must never leave the server.
- `ReadingProgress` provides already-available last-opened information.
- `AccessEvent` provides lifecycle and reader access history.
- `Ebook` provides cached operational title/author data and the internal fields
  needed by the existing mode-specific mapping validator.
- This project intentionally does not create Koha circulation checkouts. Admin
  revoke/restore must update the portal issue only.

### Existing admin and audit conventions

- The current librarian shell in `App.tsx` uses state-based tabs, Tailwind
  utility classes, Lucide icons, safe loading/error states, and the established
  institutional styling.
- Existing admin routes use `requireLibrarian` and Prisma repository/service
  calls.
- `AdminAuditLog` is the existing staff-action audit table and records actor,
  enum action, entity type/ID, safe JSON details, and timestamp.
- The current audit enum has `ISSUE_REVOKED` but no values for viewing or
  restoring a loan. Two additive enum values are required so those actions are
  accurately recorded without overloading unrelated eBook actions.

### Koha and storage-mode boundaries

- `KohaFileService.getMetadata` is the established Koha-mode mapping validator.
- `PdfStorageService.exists` plus the local eBook source/version is the
  established local-mode validator.
- The dashboard may expose only a boolean mapping status. It must not expose
  storage keys, paths, upload IDs, plugin URLs, OAuth material, or raw metadata.

## Implementation decision

1. Add an admin-loan service with an injectable repository for paginated
   filtering, safe normalization, details, revoke, restore, and auditing.
2. Add `ISSUE_VIEWED` and `ISSUE_RESTORED` to `AuditAction`, plus an additive
   migration. No table or column change is required.
3. Add librarian-only list, detail, revoke, and restore routes. Route input is
   validated with Zod; responses contain explicit safe DTOs only.
4. Restore only a currently `REVOKED`, unreturned, unexpired issue whose patron
   identifier is valid, eBook remains active, and backing mapping/file remains
   valid. Revoked reader sessions stay revoked; the patron must obtain a fresh
   issue-bound reader session.
5. Add a focused `/admin/ebooks` tab within the current librarian console, with
   server-side search/filter/pagination and a safe detail panel.
6. Preserve existing reports and patron functionality; do not return raw Prisma
   objects from the new routes.

## Identified risks and controls

- Broken object-level authorization: all routes use `requireLibrarian`; loan
  lookup occurs server-side and missing IDs return a safe `404`.
- Mass exposure: list limits are bounded and DTO fields are explicit.
- Search abuse: query length, dates, status, page, and limit are validated.
- State races: revoke/restore transitions and audit rows are written in the same
  database transaction with conditional state checks.
- Token/path exposure: reader-session token hashes and eBook storage fields are
  never selected into response DTOs.
- Mapping drift: detail and restore call the existing mode-specific validator;
  systemic Koha failures remain service errors rather than being silently
  treated as a valid mapping.
