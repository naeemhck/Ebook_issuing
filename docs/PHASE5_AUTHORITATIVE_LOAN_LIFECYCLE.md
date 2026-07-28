# Phase 5 portal lifecycle integration

This isolated, uncommitted implementation adds secure patron renewal,
authoritative revocation/expiry reconciliation, and automatic expiry
orchestration. It was not deployed or enabled, and no live data was changed.

## Configuration and capabilities

`DIGITAL_CIRCULATION_PLUGIN_RENEWALS_ENABLED` and
`DIGITAL_CIRCULATION_PLUGIN_EXPIRY_ENABLED` default to `false`.
`DIGITAL_CIRCULATION_PLUGIN_EXPIRY_INTERVAL_MS` defaults to 300000. The
renewal UI requires both the portal flag and the plugin's safe renewal
capability. The expiry job requires both its portal flag and the plugin's
automatic-expiry capability. `.env.example` documents these settings; the
ignored operational `.env` is not part of this change.

## Renewal boundary

The browser calls `POST /api/loans/:loanId/renew` with an empty body. Patron,
plugin loan/request, biblio, due-date, policy, and row-version values from the
browser are rejected. The server derives identity from the authenticated
session and exact mapping/version inputs from a fresh, correlated
`KOHA_PLUGIN` shadow and authoritative loan read.

The plugin extends its existing authoritative due date. On success the portal
synchronizes due date, renewal count, and a monotonic row version while
preserving `ACTIVE`, authority, and mapping. After an ambiguous connection
failure the service performs a fresh authoritative read using the same
correlation: it reconciles an applied renewal or reports a safe retryable
failure when unchanged. It never advances local lifecycle fields speculatively.

`BrowserLoan.can_renew` is server-computed from both capabilities, exact
mapping, `ACTIVE` state, future due date, and remaining-renewal policy. Browser
DTOs do not expose plugin identities. My eBooks requires confirmation,
disables the pending action, prevents double submission, and refreshes the due
date and renewal count. Existing Return behavior is retained.

## Reconciliation and scheduler

Fresh authoritative reads reconcile `ACTIVE`, `RETURNED`, `REVOKED`, and
`EXPIRED`, renewal values, versions, and terminal timestamps for exact
correlated shadows only. Older upstream versions cannot overwrite newer local
state and terminal loans are never reopened. Revocation and expiry invalidate
ReaderSessions while preserving reading progress and request/issue history.
Fresh reader entitlement remains independently fail-closed.

The existing server lifecycle owns one expiry timer. It starts only when
enabled, prevents overlap within a process, calls the authenticated
service-actor maintenance endpoint, records sanitized counts/correlation, and
stops cleanly. The plugin/database owns the cross-instance lock and clock.
Canonical changed loans are synchronized by exact loan/request/biblio mapping.

## Operations and testing

Operators should enable plugin capabilities before matching portal flags,
monitor the health scheduler state and last safe summary, and disable the
portal job first during rollback. Credentials, allowlist identities, database
URLs, patron data, and raw upstream responses are excluded from diagnostics.

Phase 5 focused contracts cover disabled defaults, empty browser input,
server-derived identity, safe renewal eligibility/UI, terminal
reconciliation, progress preservation, disabled/single-flight expiry, and
safe DTO boundaries. The full unit/integration and isolated E2E gates remain
required before any release.
