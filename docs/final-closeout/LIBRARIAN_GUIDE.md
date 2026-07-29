# Librarian Guide

[Back to the documentation index](../../README.md)

## Requests

Open the Digital Circulation plugin in Koha and review **Pending Requests**. Confirm the patron and title, then approve or reject each request once. Approval may create the authoritative digital loan; rejection closes the request without a loan. If the Student Portal appears stale, refresh it and verify the request by its exact `portal_request_id`; do not submit a replacement request or edit a database row.

## Loans

Use **Active Digital Loans** for staff-controlled revocation. Returned, expired, and revoked loans appear in their corresponding views. Patrons renew or return eligible loans from **My eBooks** in the Student Portal. Protected content opens only in the protected reader while the authoritative loan remains eligible.

## Reports

Navigate to **More → Reports → Saved reports → Digital Circulation → eBooks**. Select a managed report, choose runtime filters such as Item type `EBOOK`, and run it.

Plugin request, loan, and event tables are the source of Digital Circulation facts. Native Koha issues describe physical circulation and must not be interpreted as digital loans.

For synchronization or availability problems, stop repeated patron actions and follow the [Operations Runbook](OPERATIONS_RUNBOOK.md). Never use manual SQL for Digital Circulation lifecycle work.
