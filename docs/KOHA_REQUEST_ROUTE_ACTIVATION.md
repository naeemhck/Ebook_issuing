# Koha request-route activation checklist

Do not enable the Koha-backed portal route until every prerequisite has been
verified in the target environment. Never place OAuth credentials in this
document, source control, shell history, screenshots, or test output.

## Prerequisites

- [ ] Koha Digital Circulation plugin `0.2.0` is installed and enabled.
- [ ] EbookContent plugin `0.1.2` is installed and enabled.
- [ ] The OAuth client-credentials service account is verified.
- [ ] Borrower `53`, or the environment-specific service patron, is present
      in the Digital Circulation plugin allowlist.
- [ ] The service account permissions have been reviewed for least privilege.
- [ ] Portal eBook UUID-to-biblionumber shadows have been verified.
- [ ] A rollback operator and maintenance window have been identified.

## Controlled activation

1. Confirm the portal currently has
   `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED=false`.
2. Change the environment value to `true` only in the controlled test
   environment. Do not change `.env.example`.
3. Restart the portal server so it loads the new value.
4. Authenticate as the designated synthetic patron.
5. Submit one protected-eBook request through
   `POST /api/ebook-requests`.
6. Verify the browser receives the established pending-request response and
   does not receive plugin IDs, OAuth data, or reconciliation fields.
7. Verify one authoritative Koha request and one matching request-created
   event.
8. Verify the local `EbookAccessRequest.id` equals the authoritative plugin
   `portal_request_id`.
9. Verify no loan, approval, rejection, or duplicate local pending row was
   created.
10. Review sanitized logs using correlation and portal request IDs only.

For a reconciliation exercise, an exact replay requires the same
idempotency key. A normal browser resubmission generates a new key, but the
plugin's duplicate-pending response must return the existing authoritative
portal request so the local shadow can be repaired.

## Kill switch

If request authority must be returned to the legacy workflow:

1. clear or disable the Digital Circulation plugin service-account allowlist
   as appropriate for the incident;
2. set `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED=false` in the portal
   environment;
3. restart the portal server when required by the deployment;
4. confirm new portal requests use only the legacy workflow;
5. preserve correlation and authoritative request identifiers for controlled
   reconciliation—do not delete or recreate committed Koha requests
   manually.
