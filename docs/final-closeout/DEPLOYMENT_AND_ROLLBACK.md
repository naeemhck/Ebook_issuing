# Deployment and Rollback

[Back to the documentation index](../../README.md)

## Deployment

Deploy only a verified commit from the canonical portal branch. Before source replacement:

1. Record the current commit and startup procedure.
2. Take and verify the required database and deployment backups.
3. Preserve the production environment file byte-for-byte.
4. Confirm the approved Digital Circulation plugin and EbookContent plugin versions.
5. Exclude repository metadata, test artifacts, logs, and private evidence from the deployed source.

Install locked dependencies with `npm ci`, generate the Prisma client with `npm run prisma:generate`, and build with `npm run build`. Do not run a Prisma migration unless the release explicitly contains an approved migration. When an approved migration is present, use `npm run prisma:migrate:deploy`; never use development migration commands in production.

Restart only the Student Portal service tree, then verify health, database connectivity, storage mode, process ownership, ports, feature flags, lifecycle totals, and plugin version before performing read-path checks.

## Rollback

Before source replacement, retain a protected backup containing the environment file, deployed commit reference, source manifest, startup command, working directory, process topology, approved feature flags, and pre-deployment totals. Keep protected material outside public checksum evidence.

Rollback restores the verified prior source and its matching startup procedure while preserving the environment file. Disable the portal-side expiry scheduler before rollback if it was separately enabled. Recheck the same health and invariance gates. Do not compensate with direct database writes or manual Digital Circulation lifecycle changes.
