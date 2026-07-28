# Koha Digital Circulation request client

## Purpose and current scope

`server/koha/KohaDigitalCirculationClient.ts` is a server-only foundation for
creating Koha-authoritative protected eBook requests through Digital
Circulation plugin `0.2.0`.

The client is not connected to `POST /api/ebook-requests`,
`ebookRequestService`, any React component, or any production request flow.
The existing PostgreSQL-backed request behavior remains authoritative until a
later controlled integration unit.

`DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED` defaults to `false`. The flag is
strictly parsed as `true` or `false`, remains server-only, and does not switch
request persistence in this unit.

## Configuration

```dotenv
DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED=false
DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false
DIGITAL_CIRCULATION_PLUGIN_READER_ENABLED=false
DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=false
KOHA_DIGITAL_CIRCULATION_REQUEST_PATH=/contrib/jzl-digital-circulation/requests
KOHA_DIGITAL_CIRCULATION_PATRON_LOANS_PATH=/contrib/jzl-digital-circulation/patrons/{patronId}/loans
KOHA_DIGITAL_CIRCULATION_LOAN_RETURN_PATH=/contrib/jzl-digital-circulation/loans/{loanId}/return
```

Loan synchronization uses `listPatronDigitalLoans` from the same client and OAuth
stack. Authoritative patron return uses `returnLoan` (server-side only) when
`DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED=true`. See
`docs/PHASE3B_PORTAL_LOAN_SYNC_FOUNDATION.md` and
`docs/PHASE4B_AUTHORITATIVE_PATRON_RETURN.md`.

`KOHA_API_URL` already includes the Koha `/api/v1` base in this project.
Consequently, the configured relative path produces the full endpoint:

```text
POST /api/v1/contrib/jzl-digital-circulation/requests
```

Absolute and protocol-relative request URLs are rejected. Hostnames, Koha
instance names, credentials, and deployment filesystem paths are not part of
this configuration.

## Command and wire mapping

Callers supply UUIDs; the low-level client never creates or changes them:

```ts
{
  portalRequestId,
  patronId,
  biblioId,
  idempotencyKey,
  correlationId
}
```

The JSON body contains only `portal_request_id`, `patron_id`, and `biblio_id`.
`Idempotency-Key` and `X-Correlation-ID` are sent as headers. Actor identity is
derived by Koha from the OAuth token and is never accepted in the command.

All UUIDs and positive numeric IDs are validated before token or network
access. Successful responses are identity-bound to the command, restricted to
`PENDING`, and classified as `CREATED`, `IDEMPOTENT_REPLAY`, or
`DUPLICATE_PENDING`. Contradictory flags, malformed JSON, unknown fields of
interest, invalid timestamps, and identity mismatches fail as
`INVALID_UPSTREAM_RESPONSE`.

### Timestamp normalization

Every Digital Circulation request/loan timestamp is normalized at this client
boundary (`server/koha/digitalCirculationTimestamps.ts`) before it is returned
to services:

| Wire form | Portal interpretation |
|-----------|------------------------|
| `YYYY-MM-DD HH:MM:SS` / `YYYY-MM-DDTHH:MM:SS` (+ optional fraction) | UTC wall clock → canonical `...Z` |
| values with `Z` or `±HH:MM` | preserve the represented instant → canonical `...Z` |
| null optional lifecycle fields | remain null |
| malformed / impossible calendar | fail closed |

Host OS timezone must not change authoritative instants. Downstream sync and
entitlement must not reintroduce bare `Date.parse` on plugin wire strings.

## OAuth, timeout, and errors

The client reuses `KohaClient.getServiceAccessToken`, including its cached and
deduplicated client-credentials token acquisition and refresh-skew behavior.
Requests use the existing bounded Koha file-request timeout.

After one upstream `401`, the client clears the shared cached token, obtains a
new token, and retries exactly once with the identical body, portal request ID,
idempotency key, and correlation ID. Other HTTP failures are not retried.

Documented plugin errors are allowlisted and normalized. Unknown codes or
status/code mismatches become `INVALID_UPSTREAM_RESPONSE`. Network and timeout
failures become retryable `NETWORK_ERROR`; plugin `503` and `500` responses are
returned as retryable normalized failures without an automatic retry.

Logs contain only safe identifiers, HTTP status, normalized outcome/error code,
and retry count. Tokens, secrets, authorization headers, raw headers,
environment variables, database details, PDF paths, and raw transport errors
are never logged or returned.

## Return operation

`returnLoan` posts:

```text
POST /api/v1/contrib/jzl-digital-circulation/loans/{loan_id}/return
```

Command (validated, strict): `{ loanId, patronId, portalRequestId, expectedRowVersion, correlationId }`.

Wire body: `{ patron_id, portal_request_id, expected_row_version }` with
`X-Correlation-ID`. Success requires a `RETURNED` loan bound to the command
identities, plus `idempotent_replay` and matching `correlation_id`.

Normalized errors include `LOAN_NOT_FOUND`, `LOAN_CORRELATION_MISMATCH`,
`VERSION_CONFLICT`, `LOAN_NOT_RETURNABLE`, auth/input/unavailable codes, plus
local `NETWORK_ERROR` / `INVALID_UPSTREAM_RESPONSE`.

## Next controlled integration step

Request orchestration and loan sync are already wired behind their flags.
Patron return is implemented behind `DIGITAL_CIRCULATION_PLUGIN_RETURNS_ENABLED`
(default `false`). Enable only after controlled portal-to-Koha return verification.
