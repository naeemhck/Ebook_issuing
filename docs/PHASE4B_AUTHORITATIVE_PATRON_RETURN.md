# Phase 4B — Authoritative patron return (portal)

## Result

`PHASE4B_AUTHORITATIVE_PATRON_RETURN_IMPLEMENTED`

Phase 4B is **implemented** on the portal behind a disabled feature flag. It is
**not** live-verified against a deployed plugin return endpoint in this unit.

Renewal, revocation, and expiry write-back remain out of scope.

## Feature flag

```
DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=false
```

- Parsed only through server `loadConfig` boolean validation (`true` / `false`).
- Malformed values fail configuration validation.
- Server-only; not exposed through Vite / browser environment.
- Independent of requests, loans sync, and reader entitlement flags.
- Safe internal diagnostics: `digitalCirculationFeatureFlagDiagnostics(config)` /
  `DIGITAL_CIRCULATION_FEATURE_FLAGS` log (booleans only; no secrets).
- `false` (default): KOHA_PLUGIN returns remain `403 LOAN_ACCESS_DENIED` with
  internal `AUTHORITATIVE_ACCESS_NOT_ENABLED` (existing Phase 3B/4A behavior).
- `true`: activates authoritative plugin return for eligible KOHA_PLUGIN shadows.

Optional path:

```
KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH=/contrib/jzl-digital-circulation/loans/{loanId}/return
```

`{loanId}` is required. Absolute / protocol-relative URLs are rejected.

## Trust chain

```
authenticated portal session
→ trusted SafePatronUser.kohaPatronId
→ local EbookIssue ownership
→ authority KOHA_PLUGIN
→ linked EbookAccessRequest (portal UUID)
→ pluginLoanId / pluginRequestId / rowVersion present
→ ebook biblio mapping
→ fresh listPatronDigitalLoans match
→ ACTIVE or already RETURNED
→ client.returnLoan (trusted values only)
→ transactional KOHA_PLUGIN shadow sync
→ invalidateReaderSessionsForLoan
```

Browser-supplied `patronId`, `pluginLoanId`, `pluginRequestId`,
`portal_request_id`, and `row_version` are rejected on
`POST /api/loans/:loanId/return` (empty body only).

## LOCAL contract preserved

| Layer | Behavior |
|-------|----------|
| Browser | `portalApi.returnLoan(loanId)` — empty body |
| Route | Same path; LOCAL path unchanged |
| Service | `returnLoan` → `reconcileExpiry` / `returnActiveIssue` |
| Plugin | Not called for LOCAL |

## Plugin client contract

`KohaDigitalCirculationClient.returnLoan`:

- server-side OAuth only (token cache + refresh-once on 401);
- `POST` configured return path;
- body `{ patron_id, portal_request_id, expected_row_version }`;
- header `X-Correlation-ID`;
- strict Zod command/response; timestamps normalized at the client boundary;
- success requires `loan.status === RETURNED` and identity bind to the command.

## Ambiguous failures

On `NETWORK_ERROR` / retryable upstream failure after a possible commit:

1. Do **not** mark the local shadow RETURNED blindly.
2. Fresh `listPatronDigitalLoans` reconciliation.
3. Canonical RETURNED + identity match → sync locally.
4. Still ACTIVE → retryable `503 DIGITAL_CIRCULATION_UNAVAILABLE`.
5. Identity conflict → fail closed.

Definitive upstream failures leave the local shadow unchanged.

## BrowserLoan `can_return`

| Case | `can_return` |
|------|----------------|
| LOCAL + `status === active` | `true` |
| KOHA_PLUGIN + returns flag false | `false` |
| KOHA_PLUGIN + returns flag true + active | `true` |
| returned / expired / invalid / revoked | `false` |

`can_read` is unchanged. DTO never exposes authority, plugin IDs, row version,
portal request id, or Koha patron id.

## My eBooks UI

Return is shown when `can_return === true` (not gated on `can_read`).
Confirmation, pending disable, and safe errors are preserved.

## ReaderSession handling

After a successful/idempotent authoritative return, the portal calls existing
`invalidateReaderSessionsForLoan` (sets `revokedAt`). No Prisma migration.
Fresh entitlement / LOCAL authorization continues to deny returned loans.

## Next step

Checkpoint / deploy-controlled live return verification with the Digital
Circulation plugin return endpoint. Keep
`DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=false` until that unit.
