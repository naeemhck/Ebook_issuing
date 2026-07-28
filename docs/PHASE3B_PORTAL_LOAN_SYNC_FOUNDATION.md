# Phase 3B portal loan sync foundation

## Purpose

Enable authoritative Digital Circulation loan synchronization for
`GET /api/loans/my` behind a default-false feature flag.

This unit does **not**:

- grant reader entitlement for plugin shadows;
- stream protected PDFs for plugin shadows;
- issue reader tokens for plugin shadows;
- submit returns, renewals, revocation, or expiry to Koha;
- call Koha from the browser;
- deploy to production.

## Feature flag

```
DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false
```

- Parsed only through server `loadConfig` boolean validation (`true` / `false`).
- Independent of `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED`.
- Unavailable to Vite / browser bundles as a raw environment value.
- `false`: existing `listPatronLoans` behavior exactly; no Koha loan-read call.
- `true`: trusted-session sync via `syncAuthoritativeLoansForPatron`.

Reuses existing Koha base URL and OAuth client credentials. Relative path:

```
KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH=/contrib/jzl-digital-circulation/patrons/{patronId}/loans
```

## Backend-only Koha call

`KohaDigitalCirculationClient.listPatronDigitalLoans`:

- service OAuth only (existing token cache + refresh-once on 401);
- fresh `X-Correlation-ID` UUID per page;
- `GET` with `page` and `per_page` (sync uses `per_page=100`);
- no request body, browser cookie, session token, or staff credentials.

## Trusted patron mapping

```
portal session → SafePatronUser → kohaPatronId → Koha loan-read
```

The browser never supplies the Koha patron ID.

## Pagination

1. Request page 1 with `per_page=100`.
2. Validate pagination metadata.
3. Fetch remaining pages sequentially.
4. Safety cap: `AUTHORITATIVE_LOAN_PAGE_CAP = 50` (≤ 5,000 loans).
5. Fresh correlation UUID per page.
6. Fail closed on inconsistent page/total/total_pages or duplicate `loan_id`.

## Strict response validation

Zod strict schemas validate the envelope and every loan row. Any malformed row
rejects the complete synchronization.

## Correlation and cross-checks

For each upstream loan:

1. `EbookAccessRequest.id === portal_request_id` (exact UUID match).
2. Request belongs to the authenticated patron (`kohaPatronId`).
3. Upstream `patron_id` matches the request and session patron.
4. Linked `Ebook.kohaBiblioId` matches upstream `biblio_id`.

## Identity and authority

- Upsert identity: `pluginLoanId` (unique).
- Store `pluginRequestId = request_id`.
- Create/update shadows with `authority = KOHA_PLUGIN`.
- Never convert, delete, or auto-link legacy `LOCAL` rows by patron+biblio.

## Transaction behavior

1. Authenticate portal session.
2. Retrieve and validate all Koha pages (no open DB transaction).
3. Resolve and validate every request/eBook mapping.
4. Begin Prisma transaction; create/update shadows; commit.
5. Serialize and return only current upstream loans.

One write failure rolls back every shadow change from that synchronization.
There is no stale local fallback when the flag is enabled.

## rowVersion

| Local vs upstream | Behavior |
|-------------------|----------|
| local < upstream | Update authoritative lifecycle fields |
| local == upstream | Verify consistency; remain idempotent |
| local > upstream | Fail closed (`koha_loan_row_version_regression`) |

## Status and timestamp mapping

| Plugin | Local |
|--------|-------|
| `ACTIVE` | `ACTIVE` |
| `RENEWAL_PENDING` | `RENEWAL_PENDING` |
| `RETURNED` | `RETURNED` |
| `EXPIRED` | `EXPIRED` |
| `REVOKED` | `REVOKED` |

| Plugin | Local field |
|--------|-------------|
| `started_at` | `issuedAt` |
| `due_at` | `expiresAt` |
| `returned_at` | `returnedAt` |
| `revoked_at` | `revokedAt` |
| `expired_at` | `expiredAt` |
| `renewal_count` | `renewalCount` |

## Idempotency

Repeated sync with unchanged upstream data creates no duplicates, preserves
local UUIDs and progress, and returns stable browser DTOs.

## Legacy LOCAL behavior

When the flag is **enabled**, My Loans is sourced only from the validated
authoritative plugin feed and its plugin shadows. Unmatched LOCAL rows are not
merged into that response. LOCAL rows remain unchanged in the database and stay
readable under existing rules when the flag is disabled.

## Stale plugin shadows

Local `KOHA_PLUGIN` rows absent from the upstream feed are **not** deleted and
are **not** status-transitioned. They are omitted from the enabled My Loans
response. Internal diagnostic: `plugin_shadow_absent_upstream`.

## Browser DTO

Preserves the existing My Loans shape. Plugin shadows always return
`can_read: false`. Never exposes `authority`, `pluginLoanId`, `pluginRequestId`,
`rowVersion`, `portal_request_id`, OAuth details, or raw upstream payloads.

## Reader access

`KOHA_PLUGIN` remains denied:

- public `403 LOAN_ACCESS_DENIED`
- internal reason `AUTHORITATIVE_ACCESS_NOT_ENABLED`

## Errors

Public categories include `LOAN_SYNC_UNAVAILABLE`, `LOAN_MAPPING_INVALID`,
`DIGITAL_CIRCULATION_UNAVAILABLE`, and `INTERNAL_ERROR`. Upstream Koha failures
must not clear a valid portal session.

## Deployment

Local foundation only. No production deployment in this unit.

## Handoff and next verification

See [`docs/TEAMMATE_HANDOFF.md`](./TEAMMATE_HANDOFF.md) for the exact controlled
live synchronization workflow. Live verification remains blocked until a fresh
`EbookAccessRequest` exists in the local portal database and is correlated to a
plugin loan created through supported Koha staff approve/issue steps. Do not
reconstruct historical plugin request 7 with SQL.
