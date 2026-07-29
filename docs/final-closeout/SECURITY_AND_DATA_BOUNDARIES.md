# Security and Data Boundaries

[Back to the documentation index](../../README.md)

## Public evidence

Public documentation may identify released versions, commit identifiers, test totals, supported workflows, package checksums, and architectural boundaries.

## Private evidence

Environment-file contents, database connection values, credentials, OAuth values, tokens, cookies, patron information, protected-content paths, raw logs, database dumps, and operational backups remain private.

The portal service identity is configuration, not a patron credential. Patron ownership and authorization are checked before protected reader, return, or renewal actions. Digital lifecycle authority belongs to the plugin; native Koha physical-circulation records remain isolated.

Generic configuration names such as `DATABASE_URL` may be documented without values. Published evidence must never include a resolved value.
