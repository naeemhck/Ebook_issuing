# Administrator Guide

The Koha administrator maintains the Digital Circulation plugin and its approved settings. The accepted version is `v0.4.3`, schema stamp `1:0.4.3`.

## Configuration

- Enable portal requests for the approved service account.
- Enable digital loans and protected reader access.
- Enable patron returns and renewals.
- Enable staff revocation.
- Keep automatic expiry disabled in the accepted configuration.
- Set renewal duration and maximum renewals according to library policy.

After configuration changes, save once and verify that the authenticated configuration page shows the persisted values. Use normal plugin interfaces for lifecycle work. Do not edit authoritative lifecycle rows directly.

Managed reports appear in Koha Saved Reports under the Digital Circulation organization. Their lifecycle data comes from plugin tables, with catalogue item type used only to classify titles.
