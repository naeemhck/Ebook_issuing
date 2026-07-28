# Phase 3B schema and reader-access isolation

## Purpose

This unit prepares the portal PostgreSQL schema for later authoritative
Digital Circulation loan synchronization and isolates plugin-backed loan
shadows from protected reader/PDF access.

It does **not**:

- call the plugin loan-read API;
- enable a loan-sync feature flag;
- create plugin-backed `EbookIssue` rows;
- issue reader tokens for plugin loans;
- stream PDFs for plugin loans;
- implement returns, renewals, revocation submission, or expiry against Koha.

## Authority model

`EbookIssue.authority` discriminates loan authorship:

| Value | Meaning |
|-------|---------|
| `LOCAL` | Portal-authored loan (legacy / local approval flow). Default for all existing rows. |
| `KOHA_PLUGIN` | Shadow of an authoritative plugin loan. |

Constraints:

- `LOCAL` rows must keep `plugin_loan_id` null.
- `KOHA_PLUGIN` rows must store a unique `plugin_loan_id`.

## Additive fields

| Field | Maps to plugin | Notes |
|-------|----------------|-------|
| `pluginLoanId` | `loan_id` | Unique external identity for idempotent sync |
| `pluginRequestId` | `request_id` | Optional shadow metadata |
| `rowVersion` | `row_version` | For later optimistic sync |
| `expiredAt` | `expired_at` | Lifecycle instant; **not** the due date |
| `expiresAt` (existing) | `due_at` | Contractual due date |
| `status` | `status` | Adds `RENEWAL_PENDING` |

## Reader access isolation

All protected-content paths go through `authorizeLoanAccess`:

- `/api/secure/request-token`
- `/api/reader/:issueId/document`
- progress / reading-history / download-log routes that authorize via the same helper

Rule:

> Any `authority = KOHA_PLUGIN` loan is denied with public HTTP 403 `LOAN_ACCESS_DENIED`
> and a fixed safe message, even when `status = ACTIVE` and eBook mapping is otherwise valid.
> Internally the normalized diagnostic reason is `AUTHORITATIVE_ACCESS_NOT_ENABLED`.
> The browser never receives `KOHA_PLUGIN`, plugin IDs, authority, or that diagnostic reason.

My Loans DTO behavior:

- plugin shadows may appear with `status: "active"` for display readiness later;
- `can_read` is always `false` for plugin-authoritative rows.

Local expiry/return/admin revoke-restore jobs and helpers only mutate `LOCAL` rows.

## Migration

`prisma/migrations/20260725120000_add_plugin_loan_shadow_fields`

- additive only;
- backfills `authority = LOCAL` for existing rows;
- leaves `plugin_loan_id` null on legacy loans;
- does not delete or rewrite loan identities.

## Handoff

For setup, environment names, and the controlled continuation workflow, see
[`docs/TEAMMATE_HANDOFF.md`](./TEAMMATE_HANDOFF.md).

## Next unit (out of scope here)

Authoritative My Loans synchronization may:

1. fetch plugin loans with the service actor;
2. correlate via `EbookAccessRequest.id` = `portal_request_id`;
3. upsert `KOHA_PLUGIN` shadows keyed by `pluginLoanId`;
4. still keep reader/PDF access disabled until an explicit reader-access phase.
