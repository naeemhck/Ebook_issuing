# Koha-backed request orchestration

## Current state

The Koha Digital Circulation plugin is the optional authority for whether a
pending protected-eBook request exists. PostgreSQL remains the compatibility
read model used by the current patron and librarian views.

The existing route is wired behind a deliberately disabled feature flag:

- `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED` defaults to `false`.
- false selects only the legacy `requestEbook` workflow;
- true selects only the Koha-backed orchestration workflow;
- the route never invokes one authority as fallback for the other.

The default browser behavior therefore remains unchanged until an operator
explicitly activates the flag.

## HTTP route integration

`POST /api/ebook-requests` remains protected by `requirePatron` and retains
the browser body contract:

```json
{ "ebook_id": "portal-ebook-uuid" }
```

The strict body schema rejects patron, actor, source, status, Koha identifier,
and operation-identifier fields. The authenticated session's
`kohaPatronId` is the only request subject.

At the application boundary, one explicit flag branch chooses the authority.
The legacy branch retains its existing mapping check, active-loan handling,
duplicate handling, status codes, messages, and serialization. The Koha
branch generates `portalRequestId`, `idempotencyKey`, and `correlationId`
once with `crypto.randomUUID()`, then passes them unchanged to the
orchestration service.

`CREATED` maps to the existing 201 pending response.
`IDEMPOTENT_REPLAY` and `DUPLICATE_PENDING` map to the existing 200
duplicate-pending response. Only the reconciled local request is passed
through the established public serializer; plugin request IDs, row versions,
correlation IDs, and reconciliation flags are not returned to the browser.

## Authority and ordering

The application service performs:

1. strict internal command validation;
2. feature-flag enforcement;
3. exact portal eBook UUID to stored Koha biblionumber resolution;
4. one Digital Circulation client call;
5. authoritative-result validation;
6. idempotent local shadow reconciliation;
7. a sanitized portal-side result.

There is no local intent insert before Koha. The existing `PENDING` state is a
business state and is not reused as an uncommitted intent marker. EbookContent
metadata is not requested by the orchestration service: the Digital
Circulation plugin remains authoritative for protected-content eligibility.

This is **Koha authority + recoverable local shadow**, not a distributed
transaction.

## Command identifiers

The route/application boundary owns all three UUIDs:

- `portalRequestId` is created once for the logical portal request;
- `idempotencyKey` is created once and remains stable for the logical
  submission;
- `correlationId` identifies that logical submission.

The service never generates replacement identifiers. OAuth refresh, the
client's one permitted 401 transport retry, and a controlled reconciliation
retry reuse the supplied identifiers unchanged.

`EbookAccessRequest.id` is a UUID primary key and is technically and
semantically suitable for the plugin `portal_request_id`. Reconciliation
therefore uses:

```text
local EbookAccessRequest.id = authoritative plugin portal_request_id
```

For `DUPLICATE_PENDING`, the returned authoritative UUID may differ from the
attempted UUID. The returned UUID is used for lookup and repair.

## Mapping and patron identity

The Prisma mapping resolver performs an exact UUID lookup of the existing
portal eBook shadow and reads its unique `kohaBiblioId`. It does not trust a
client biblionumber, inspect filenames or URLs, or access protected bytes.
Missing eBooks return `EBOOK_NOT_FOUND`; missing, non-positive, unsafe, or
resolver-invalid mappings return `INVALID_MAPPING`.

The existing local request schema requires patron card-number and identity
snapshots for librarian compatibility. Those values cannot be inferred from a
numeric patron ID. Consequently, the Prisma request repository is explicitly
bound per HTTP request to the authenticated `SafePatronUser` snapshot. The
factory shares only the OAuth-capable Digital Circulation client; it never
stores patron identity globally. The repository rejects a command whose
numeric patron ID differs from that trusted snapshot.

## Reconciliation

After `CREATED`, `IDEMPOTENT_REPLAY`, or `DUPLICATE_PENDING`, the service:

- looks up the local shadow by the authoritative portal UUID;
- accepts a compatible existing `PENDING` shadow without writing;
- creates a missing `PENDING` shadow using the authoritative UUID and
  timestamp;
- refuses to create beside a different legacy pending row for the same
  patron/eBook pair, because that row cannot safely be relabeled as the
  authoritative UUID;
- creates no loan, approval, rejection, audit payload, or plugin guard state;
- rereads the winner after a single Prisma `P2002` uniqueness race;
- does not use an insert retry loop.

A replay or duplicate result that creates a missing shadow reports
`localShadowRepaired: true`. Conflicting local identity, eBook, biblionumber,
status, or loan state fails reconciliation instead of overwriting data.

If Koha commits but local persistence fails, the result is the safe,
retryable `LOCAL_RECONCILIATION_FAILED` classification. It contains only the
correlation ID, plugin numeric request ID, and authoritative portal UUID
needed for controlled repair. Retrying the logical operation with the same
identifiers lets Koha return `IDEMPOTENT_REPLAY`, after which the missing
shadow can be repaired.

A browser resubmission is a new HTTP request and therefore receives a new
idempotency key. Exact replay requires the original key, but recovery remains
possible because the plugin's duplicate-pending guard returns the existing
authoritative portal UUID, allowing the local shadow to be repaired.

The route returns HTTP 503 for reconciliation failure and does not call the
legacy service. This no-fallback rule is mandatory because Koha may already
have committed the authoritative request.

## Numeric plugin request ID

The plugin numeric `request_id` has no semantically correct portal column.
It is not stored in `issueId`, `kohaBiblioId`, `ebookId`, notes, status text,
or another metadata field. It remains in the sanitized service result and
safe operational logs. Persisting it later would require an explicit,
uniquely constrained external-request-ID schema field and a migration; that
decision is outside this unit and is not required for UUID-based
reconciliation.

## Data and logging restrictions

The local shadow stores only the existing request compatibility fields.
Neither it nor logs contain OAuth tokens, client secrets, authorization
headers, raw plugin bodies, protected file paths, EbookContent upload paths,
stack traces, audit payloads, or plugin database guard fields.

Safe logs contain only correlation ID, attempted and authoritative portal
UUIDs, plugin request ID, patron ID, biblionumber, normalized outcome/error,
and whether a shadow repair occurred.

## Controlled activation

The route wiring is complete but disabled by default. Operators must follow
the separate activation checklist, validate the plugin and OAuth service
account in a controlled environment, enable the flag only in environment
configuration, restart the portal, verify one synthetic request end to end,
and retain the documented kill switch.
