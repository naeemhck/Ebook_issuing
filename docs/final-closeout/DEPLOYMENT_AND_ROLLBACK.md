# Deployment and Rollback

## Deployment

Deploy only a verified canonical portal commit. Preserve the production environment file byte-for-byte, exclude repository metadata and test artifacts, and do not run a Prisma migration unless a release explicitly contains an approved migration.

Restart only the portal service tree, then verify health, database connectivity, storage mode, process ownership, ports, feature flags, lifecycle totals, and plugin version before performing read-path checks.

## Rollback

Before source replacement, retain a protected backup containing the environment file, deployed commit reference, source manifest, startup command, working directory, process topology, approved feature flags, and pre-deployment totals. Keep protected material outside public checksum evidence.

Rollback restores the verified prior source and its matching startup procedure while preserving the environment file. Recheck the same health and invariance gates. Do not compensate with direct database writes.
