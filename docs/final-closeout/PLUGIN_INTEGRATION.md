# Plugin Integration

[Back to the documentation index](../../README.md)

The Student Portal integrates with the [Digital Circulation plugin `v0.4.3`](https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/releases/tag/v0.4.3) at schema stamp `1:0.4.3`. The plugin source release is commit `9414f48093416f37726f8cf6e793bfaef94f9cae`, tagged `v0.4.3`. The EbookContent plugin `v0.1.2` provides protected-content delivery integration.

The plugin is authoritative for requests, loans, and events. The portal holds synchronized shadows for presentation and patron workflow.

Request reconciliation uses exact `portal_request_id` correlation. It does not reuse an unrelated pending request. When an approved request shadow is absent, the portal can reconstruct it and attach the existing authoritative loan without issuing a duplicate.

Feature availability is jointly controlled by portal and plugin configuration. Requests, loans, reader, returns, and renewals are enabled in the accepted release; automatic expiry is disabled.
