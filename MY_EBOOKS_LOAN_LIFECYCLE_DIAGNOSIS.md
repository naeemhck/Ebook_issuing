# My eBooks Loan Lifecycle Diagnosis

Date: 2026-07-16  
Branch: `v4-koha-backed-reader`

## Existing architecture discovered

### Authentication and session

- Express owns the browser-facing API and embeds Vite in development.
- Patron and librarian authentication terminate at server-only routes.
- The browser receives an HTTP-only, same-site portal session cookie; it never
  receives Koha OAuth credentials or service tokens.
- Patron identity is stored in `req.session.user`. The authoritative patron key
  used by lending is `kohaPatronId`; issue and reader routes do not accept a
  browser-supplied patron ID.
- `requirePatron`, `requireLibrarian`, and `requirePatronOrLibrarian` provide the
  existing route-level role checks.

### Authoritative loan source

The portal PostgreSQL `EbookIssue` record is the existing authoritative digital
loan. Koha is authoritative for patron identity, catalogue records, and mapped
`EBOOK_PDF` content, but this project does not currently create Koha circulation
checkouts for digital issues. Consequently, returning a portal digital issue
must update the existing `EbookIssue`; it must not invent a new Koha check-in or
duplicate circulation workflow.

`EbookIssue` already contains all required lifecycle fields:

- UUID issue ID;
- portal eBook ID and Koha patron ID;
- issue and expiry timestamps;
- return and revocation timestamps;
- `ACTIVE`, `EXPIRED`, `RETURNED`, and `REVOKED` states;
- reader sessions, progress, access events, and download logs.

No database migration is required for My eBooks.

### Existing routes reused

- `POST /api/issues` creates a digital issue from the authenticated patron.
- `GET /api/issues/check-active` resolves the selected title's current issue.
- `POST /api/issues/:id/return` performs the existing idempotent early return.
- `POST /api/secure/request-token` creates an issue-bound reader session.
- `GET|HEAD /api/reader/:issueId/document` streams through the protected reader.
- `GET /api/issues/:issueId/progress` restores reading position.
- `POST /api/reading-history` stores progress.
- `GET /api/catalog/search` and `GET /api/ebooks/access` remain the catalogue
  and authoritative-detail paths.

### eBook mapping and file validity

- Koha mode validates mapping metadata through `KohaFileService.getMetadata`.
  That enforces active mapping, private/permanent state, category `EBOOK_PDF`,
  PDF MIME type, positive file size, and safe normalized metadata.
- Koha content is fetched server-to-server through the plugin and is never
  exposed as a public URL.
- Local mode requires an active portal eBook with an uploaded storage version
  and a file that exists in `PdfStorageService`.
- Catalogue modes are selected by the existing strict `PDF_STORAGE_MODE`
  configuration and remain isolated.

### Reader authorization

Reader tokens are random, stored only as SHA-256 hashes, tied to one issue, and
bounded by issue expiry. Existing validation checks token revocation/expiry,
issue ownership, issue status and due date, and eBook status. The PDF route also
checks the mapped Koha content or local protected file before streaming.

### Existing frontend conventions

- `App.tsx` uses state-based portal tabs rather than a routing package.
- Student navigation, session restoration, catalogue search, details, issue,
  return, reader opening, notifications, loading states, and institutional
  COMSATS/Junaid Zaidi Library styling already exist.
- Reader actions use the issue ID returned by the backend. They do not derive an
  issue ID from a biblio or eBook ID.
- The UI uses Tailwind utility classes plus institutional tokens in
  `src/index.css`, Lucide icons, safe route-specific messages, and native
  confirmation for destructive patron actions.

## Current expiry enforcement

Expiry is currently enforced by a combination of:

1. `createIssue`, which marks expired active issues for the selected eBook;
2. `GET /api/issues/check-active`, which also marks selected-title issues;
3. `readerSessionService`, which rejects an expired issue or token;
4. the PDF stream, which calls reader-session validation;
5. an optional background expiry job, which updates statuses, revokes reader
   sessions, and writes expiry access events.

Koha does not currently enforce the portal digital-loan due date. The plugin
enforces mapped-file access for the portal's authorized service account, while
the portal must enforce individual patron issue ownership and lifecycle.

## Risks identified

- Expiry and ownership decisions are duplicated and can drift between issue,
  token, PDF, and progress routes.
- Reading-progress routes currently check ownership but do not reject returned
  or expired issues.
- There is no authenticated patron-wide loan-list endpoint.
- The selected-book state exposes only one active issue and cannot present
  returned or expired history.
- Mapping validity must be treated separately from loan state: an otherwise
  active issue is not readable when its Koha mapping or local protected file is
  invalid.
- A Koha outage must not be silently misclassified as an invalid mapping or leak
  internal upstream details.
- Returning an issue must revoke all reader sessions exactly once and remain
  safe under repeated requests.

## Focused implementation plan

1. Add a shared loan-lifecycle service that:
   - derives `active`, `expired`, `returned`, or `invalid` server-side;
   - reconciles due active issues and revokes reader sessions;
   - authorizes issue access by session patron, due date, return state, eBook
     state, and a mode-specific mapping validator;
   - implements idempotent, ownership-checked return.
2. Add `GET /api/loans/my` and `POST /api/loans/:loanId/return`, preserving the
   existing issue/return routes for compatibility.
3. Route token creation, reader-session validation, progress read/write, and
   selected-title issue resolution through the shared lifecycle decision.
4. Add a browser-safe normalized loan contract with no patron ID, path, token,
   raw Koha response, or internal URL.
5. Add `/my-ebooks` behavior to the existing state-based student shell, with
   grouped active/expired/returned/invalid cards, return confirmation, safe
   states, remaining-time labels, and existing reader reuse.
6. Add synthetic unit/contract tests, run TypeScript, Prisma validation, the
   full Vitest suite, and the production build, then document manual browser and
   live-Koha validation separately.

