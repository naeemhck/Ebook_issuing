# Koha-integrated eBook portal

React 19, Vite, TypeScript, Express, Prisma, and PostgreSQL portal for Koha 26.05. Node.js 20+ and PostgreSQL 15+ are required. Koha remains the source of truth for patrons, authentication, status, categories, and bibliographic metadata. PostgreSQL stores only portal records and limited issue-time patron snapshots; PDF/EPUB files remain in protected filesystem storage.

## Database setup

Create separate development and test databases and roles with only the permissions they require. Copy `.env.example` to `.env`, set `DATABASE_URL` for development and `TEST_DATABASE_URL` for automated database tests, and set a strong `SESSION_SECRET`. Never point `TEST_DATABASE_URL` at development or production: database integration tests may clear test data.

```text
npm install
npm run prisma:generate
npm run prisma:migrate:dev -- --name initial_portal_database
npm run dev
```

Production deploys should run `npm run prisma:migrate:deploy` after a verified backup. Use `npm run prisma:studio` only from a trusted administrative environment.

The `portal_sessions` table is created by the versioned migration and used by `connect-pg-simple`; sessions therefore survive application restarts. Changing `SESSION_TABLE_NAME` requires a corresponding reviewed migration. Normal runtime fails closed if PostgreSQL is unavailable and never falls back to MemoryStore. MemoryStore exists only for isolated unit tests.

## Legacy JSON migration

Back up PostgreSQL and retain `data-store.json`, then run:

```text
npm run db:import-legacy:dry
npm run db:import-legacy
```

The importer validates rows, ignores legacy configuration/secrets, upserts eBooks by Koha biblio ID, reports invalid/skipped rows, and creates a timestamped source backup before writes. Runtime code never reads or modifies the JSON file.

## Authentication and jobs

Patron and librarian authentication remains Koha-backed. OAuth2 service credentials locate patrons and call Koha's narrowly permissioned `/auth/password/validation` operation; librarian credentials continue to use the configured Basic-auth staff verification adapter. Submitted passwords are never persisted. Successful authentication is held in the PostgreSQL-backed Express session.

When `ISSUE_EXPIRY_JOB_ENABLED=true`, a non-overlapping job expires overdue issues, revokes reader sessions, and records access events at `ISSUE_EXPIRY_JOB_INTERVAL_MS`. Stream validation independently checks issue and reader-session expiry. Multi-instance production will require a distributed scheduler/leader lock.

## Validation and migration checklist

- Verify a current PostgreSQL backup and restore procedure.
- Confirm `DATABASE_URL` and `TEST_DATABASE_URL` name different databases.
- Run `npm run prisma:generate`.
- Review `prisma/migrations/*/migration.sql`, including constraints and partial indexes.
- Run `npm run prisma:migrate:dev -- --name initial_portal_database` locally.
- Run the legacy dry run, review all skipped/error counts, then import.
- Run `npm run lint`, `npm test`, and `npm run build`.
- Test `/api/health` and librarian-only `/api/admin/database/health`.
- Restart the server and verify session/eBook/issue persistence.
- In production, back up first and run `npm run prisma:migrate:deploy`.

## Troubleshooting

- Cannot connect: verify PostgreSQL is running, hostname/port/firewall are correct, and the role can connect to the selected database.
- Migration failure: stop, retain the error, restore if necessary, and inspect migration history; do not manually mark a failed migration successful without reconciliation.
- Session table missing: apply migrations and confirm `SESSION_TABLE_NAME` matches the migrated table.
- Prisma client not generated: run `npm run prisma:generate` after installing dependencies or changing the schema.
- Legacy validation errors: run the dry mode, correct or explicitly exclude invalid source rows, and rerun; rows are never silently discarded.

Current file upload remains temporary base64/filesystem storage. PostgreSQL does not contain document binaries. PDF.js, object storage, production deployment, and multi-instance scheduling remain later phases; this project is not production-ready.
