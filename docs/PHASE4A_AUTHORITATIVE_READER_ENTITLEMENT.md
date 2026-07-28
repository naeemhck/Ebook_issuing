# Phase 4A — Authoritative protected-reader entitlement foundation

## Result

`PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT_LOCAL_LIVE_VERIFIED`

Phase 4A is **implemented and locally live-verified**. The feature flag remains
disabled by default pending a separately authorized release/deployment decision.

It does **not** implement return, renewal, revocation, or expiry write-back, and
it is **not** production-enabled.

## Feature flag

```
DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=false
```

- Parsed only through server `loadConfig` boolean validation (`true` / `false`).
- Malformed values fail configuration validation.
- Server-only; not exposed through Vite / browser environment.
- Independent of `DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED`.
- Loan synchronization may remain enabled while reader entitlement is disabled.
- `false`: preserves exact prior `403 LOAN_ACCESS_DENIED` /
  internal `AUTHORITATIVE_ACCESS_NOT_ENABLED` denial.
- `true`: activates fresh authoritative verification before reader access.

## Trust chain

```
authenticated portal session
→ trusted SafePatronUser
→ trusted kohaPatronId
→ local EbookIssue ownership
→ authority KOHA_PLUGIN
→ pluginLoanId
→ fresh authoritative patron-loan read
→ exact authoritative loan match
→ request correlation
→ patron cross-check
→ biblio cross-check
→ lifecycle validation
→ protected-content mapping validation
→ short-lived reader authorization
```

Fail closed at any step. Local shadows never independently grant access.
Browser-provided patron, loan, request, biblio, authority, or row-version values
are never trusted as entitlement inputs.

## Fresh authoritative verification

`verifyAuthoritativeReaderEntitlement` uses the existing
`KohaDigitalCirculationClient.listPatronDigitalLoans`:

- server-side OAuth only (existing token cache + refresh-once);
- fresh `X-Correlation-ID` per page;
- `per_page=100` with page cap 50;
- no browser cookies or portal session tokens forwarded to Koha;
- no second OAuth implementation;
- no new plugin endpoint.

## Digital Circulation timestamp contract (portal)

Plugin loan/request timestamps commonly arrive as naive SQL-style strings
(`YYYY-MM-DD HH:MM:SS` or `YYYY-MM-DDTHH:MM:SS`). The portal normalizes every
Digital Circulation timestamp at the `KohaDigitalCirculationClient` boundary via
`server/koha/digitalCirculationTimestamps.ts`:

- naive values are interpreted as **UTC** (host OS timezone must not change the instant);
- offset-aware values (`Z` / `±HH:MM`) preserve their represented instant;
- valid values become canonical ISO-8601 UTC (`...Z`) for `Date`, Prisma, lifecycle, and DTOs;
- malformed or impossible calendar values fail closed (`INVALID_UPSTREAM_RESPONSE` / entitlement denial).

Sync and entitlement reuse the same normalizer. Do not reintroduce bare `Date.parse`
on plugin wire timestamps.

Equal-`rowVersion` shadows whose identity/status/renewal fields still match may
refresh lifecycle timestamps during sync (repairing host-local misparses). Divergent
identity fields at equal `rowVersion` still fail closed.

## Request-to-shadow linking invariant

Authoritative My Loans synchronization must keep:

`EbookAccessRequest.id = portal_request_id`
→ `EbookAccessRequest.issueId = KOHA_PLUGIN EbookIssue.id`

Inside the same Serializable transaction that creates/updates the shadow:

- null `issueId` is repaired to the synchronized shadow UUID (normal sync path; no SQL);
- matching `issueId` is idempotent;
- a different `issueId` fails closed (`request_issue_conflict`) and never overwrites;
- local request **status** is left unchanged (entitlement depends on the validated issue link,
  not a cosmetic local APPROVED rewrite).

No Prisma migration is required. Manual SQL repair of `issue_id` is forbidden.

## Exact identity checks

From the fresh plugin patron-loan response, find exactly one row where:

`loan_id = local pluginLoanId`

Then require:

- `request_id = local pluginRequestId`
- `patron_id = trusted kohaPatronId`
- `biblio_id = linked Ebook.kohaBiblioId`
- `portal_request_id = EbookAccessRequest.id` linked by `issueId`

Reject missing, duplicate, request, portal-request, patron, biblio, or authority conflicts.
Do not silently remap the shadow.

## Row-version behavior

Require `authoritative row_version >= local rowVersion`.

| Relation | Behavior |
|----------|----------|
| greater | update the existing shadow, then continue |
| equal | continue only when authoritative fields are consistent |
| lower | deny with `authoritative_entitlement_row_version_regression` |

Local `rowVersion` is never decremented.

## Lifecycle entitlement rules

Only `status = ACTIVE` is entitled, with:

- valid `started_at` (not beyond 60s future clock skew);
- valid `due_at` and `now < due_at`;
- `returned_at`, `revoked_at`, and `expired_at` all null.

Deny `RENEWAL_PENDING`, `RETURNED`, `EXPIRED`, `REVOKED`, due loans, and contradictory timestamps.
Do not infer entitlement solely from local timestamps or calculate due dates locally.

## Mapping validation

After authoritative loan verification, validate the linked Ebook through the existing
EbookContent metadata path (`validateMapping`). Deny with the existing safe mapping
error contract when invalid. Never expose storage path, Koha URL, filename, or plugin internals.

## Verified capability

`VerifiedAuthoritativeEntitlement` is an opaque, request-scoped proof:

- created only by `verifyAuthoritativeReaderEntitlement`;
- sealed in a module-private `WeakSet` (forged plain objects fail);
- bound to local loan ID, authenticated patron, linked Ebook, authoritative row version,
  verification timestamp, and due time;
- never placed into browser-visible JWT claims or My Loans DTOs;
- required by `authorizeLoanAccess` when the reader flag is true for `KOHA_PLUGIN`.

## Token and session behavior

- Existing opaque hashed reader token / `ReaderSession` model is reused.
- Token lifetime remains `PDF_READER_IDLE_TIMEOUT_MS` (default 300000), capped by loan due.
- No `pluginLoanId`, `pluginRequestId`, authority, rowVersion, or portal_request_id in
  browser-readable claims or token responses.
- Access sessions are created only after successful entitlement.
- Stale session rows have no authorization effect without a fresh entitlement proof.

## Per-protected-request revalidation

Every KOHA_PLUGIN:

- reader-token issuance;
- PDF metadata / byte-range (`/api/reader/:issueId/document`);
- progress read/write;

performs fresh authoritative entitlement verification before access.
A previously issued token does not make plugin access permanently valid.

Immediate revocation principle: when authoritative status becomes RETURNED / EXPIRED /
REVOKED / due / identity conflict, subsequent protected requests are denied before bytes
are returned, and reader sessions for that loan are invalidated when the denial is 403.

Upstream outage after token issuance fails closed with
`503 DIGITAL_CIRCULATION_UNAVAILABLE` and returns no PDF bytes.

## My Loans `can_read`

| Flag | Behavior |
|------|----------|
| reader false | KOHA_PLUGIN `can_read` remains false |
| reader true + loans sync | `can_read` from sync freshness + mapping validation |
| reader true + loans sync false | per-shadow fresh verification on list (same entitlement service); LOCAL loans remain listed |

Freshness boundary for the sync path: `can_read` reflects the authoritative loan set fetched
during that My Loans synchronization, plus mapping validation. Protected routes still
re-verify on every request.

## Public errors

| Condition | Public response |
|-----------|-----------------|
| Entitlement absent / non-active | `403 LOAN_ACCESS_DENIED` |
| Mapping invalid | existing safe mapping contract (`409 ISSUE_INVALID` where applicable) |
| Upstream unavailable | `503 DIGITAL_CIRCULATION_UNAVAILABLE` |
| Malformed upstream | safe generic service error |

Do not expose plugin loan/request IDs, portal request IDs, rowVersion, authority,
OAuth state, raw Koha/Prisma errors, or stack traces.

## Session / login regression

Upstream entitlement failures must not clear the authenticated portal patron.
Only genuine portal-session authentication failure may clear the portal user.

## Expected authoritative call volume

| Surface | Fresh upstream loan-list |
|---------|--------------------------|
| My Loans (reader on, sync off) | one verification chain per KOHA_PLUGIN shadow |
| My Loans (loans sync on) | one sync chain per list |
| Token issuance | yes |
| PDF metadata / each byte-range | yes |
| Progress write | yes |

Security takes precedence over caching. No cache may permit access after return,
revocation, or expiry.

## Status

`PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT_LOCAL_LIVE_VERIFIED`

Phase 4A is implemented and locally live-verified. The feature flag remains
disabled pending the next controlled release/deployment decision.

## Verified architecture

- Browser never calls Koha directly.
- Server resolves trusted patron identity from the portal session.
- Server fetches authoritative patron loans from Digital Circulation.
- Exact patron / request / biblio / `portal_request_id` correlation is enforced.
- ACTIVE lifecycle and due-date checks are enforced (naive timestamps = UTC).
- Request-to-shadow relation (`EbookAccessRequest.issueId`) is required.
- EbookContent mapping is revalidated before protected content access.
- Reader tokens are opaque and short-lived (~300 seconds idle timeout).
- Document and progress operations revalidate entitlement.
- No native Koha circulation rows are used or modified.

## Verified controlled workflow

Safe identifiers only (no card numbers, passwords, tokens, or connection strings):

| Item | Value |
|------|-------|
| Koha host | `192.168.5.114` |
| Patron | `57` |
| Biblio | `3` |
| Local Ebook | `fb0bdf96-16fb-4fdc-a16d-25d78c956aed` |
| Local request | `ca7c52bd-a4b4-445d-8763-f7d6d661831c` |
| Plugin request | `9` (APPROVED) |
| Plugin loan | `3` (ACTIVE) |
| Local KOHA_PLUGIN shadow | `75f0ef7b-dec3-4dc2-a1aa-268e6e0cdb5e` |

Historical patron `52` / request `8` / loan `2` remain reserved and are not reconstructed.

## Verified results

| Check | Result |
|-------|--------|
| Disabled `can_read` | `false` |
| Enabled `can_read` | `true` |
| Read button | visible when enabled |
| Authoritative entitlement | `authoritative_entitlement_verified` |
| Reader-token issuance | HTTP 200 |
| Document HEAD | 200; `application/pdf`; Content-Length `1628` |
| Absolute byte ranges | 206 |
| Invalid range | 416 |
| PDF.js rendering | 4 pages |
| Next / Previous / page boundaries | PASS |
| Zoom | PASS |
| Progress | saved page 2 → 3; restore opens page 3 |
| Browser DTO disclosure | PASS (no plugin IDs / authority / rowVersion) |
| Plugin and native Koha data | unchanged (read-only) |
| Final reader flag | restored to `false` |

## Limitation

- Suffix-range form such as `bytes=-N` is not currently supported by the upstream
  EbookContent endpoint (returns 416).
- Absolute HTTP ranges work correctly and were used for live verification.
- PDF.js live behavior succeeded with absolute ranges.
- Suffix-range support is **not** required for Phase 4A acceptance.

## PDF.js reader navigation (portal UI)

Document identity for PDF.js loading is `(issueId, reader token)`.

- `getDocument` runs when that identity changes, not when the page changes.
- `initialPage` is a per-document seed (restored progress on open / remount).
- Next/Previous update local page state and call `onPageChange` for progress.
- Parent rerenders that pass the updated page back as `initialPage` must not reload the PDF.
- Live controlled verification confirmed Next/Previous without document reload races.
- Authorization, reader-token issuance, and protected PDF routes remain flag-gated.

## Out of scope

- Return write-back to Koha / Digital Circulation
- Renewal write-back
- Staff revocation write-back
- Automatic expiry synchronization write-back
- Production deployment / enabling the reader by default
- Digital Circulation or EbookContent plugin changes
- Native Koha circulation issue creation

## Explicit non-goals (foundation unit)

- No Digital Circulation plugin changes
- No EbookContent changes
- No new Koha routes / plugin tables
- No browser OAuth
- No Prisma migration for Phase 4A
- No manual SQL repair of `issue_id`

## LOCAL-loan preservation

LOCAL authorize / token / PDF / progress behavior remains unchanged.
