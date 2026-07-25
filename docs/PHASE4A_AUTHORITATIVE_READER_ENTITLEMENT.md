# Phase 4A — Authoritative protected-reader entitlement foundation

## Result

`PHASE4A_AUTHORITATIVE_READER_ENTITLEMENT_READY`

This unit adds a default-disabled, server-side entitlement boundary so a
`KOHA_PLUGIN` loan becomes readable only after fresh authoritative verification.

It does **not** deploy or enable the feature against the live controlled Koha host,
and it does **not** implement return, renewal, revocation, or expiry write-back.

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

## Controlled live adaptation (reference only)

Not deployed in this unit. Historical Phase 3B live verification used:

- Koha host `192.168.5.113`
- controlled patron `52`
- plugin request `8`, loan `2`
- historical request `7` was not reconstructed

## Explicit non-goals

- No Digital Circulation plugin changes
- No EbookContent changes
- No new Koha routes / plugin tables
- No lifecycle write-back to Koha
- No browser OAuth
- No production deployment design
- No Prisma migration in this unit

## LOCAL-loan preservation

LOCAL authorize / token / PDF / progress behavior remains unchanged.
