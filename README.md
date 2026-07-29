# Koha Digital Circulation Student Portal

## Project overview

This repository contains the Student Portal for the Koha Digital Circulation system. It provides the patron-facing catalogue, request, loan, and protected-reader experience while Koha and the Digital Circulation plugin remain authoritative for digital lifecycle state.

## Main features

- eBook catalogue
- Student authentication
- Digital access requests
- My eBooks
- Protected PDF reader
- Patron renewal
- Patron return
- Koha-authoritative request and loan synchronization

## Required components

- Koha
- [Digital Circulation plugin v0.4.3](https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/releases/tag/v0.4.3)
- EbookContent plugin v0.1.2
- PostgreSQL 15 or later
- Node.js 20 or later

## Repository status

- Canonical branch: `feature/phase5-authoritative-loan-lifecycle`
- Completed handover commit baseline: `ab9eb5e0a6a95ab772d809f93d49bafbb29dc107`
- Automatic expiry: intentionally disabled
- Native Koha physical circulation: separate from Digital Circulation

Documentation-cleanup commits follow the completed handover baseline; they do not change the accepted application release or verified production-code baseline. The canonical [portal source](https://github.com/naeemhck/Ebook_issuing/tree/feature/phase5-authoritative-loan-lifecycle) remains on the branch above.

## Safe setup overview

Create separate development and test PostgreSQL databases. Never use a production database for local setup or automated testing.

```powershell
git clone https://github.com/naeemhck/Ebook_issuing.git
cd Ebook_issuing
git checkout feature/phase5-authoritative-loan-lifecycle
npm ci
Copy-Item .env.example .env
npm run prisma:generate
npm run prisma:migrate:deploy
npm run build
npm run dev
```

Replace every placeholder in the local `.env` through a secure administrative process before starting the portal. Keep `DATABASE_URL` and `TEST_DATABASE_URL` distinct, and ensure the test database name clearly identifies it as a test database. For configuration and release controls, use the [Administrator Guide](docs/final-closeout/ADMINISTRATOR_GUIDE.md). For deployment, backup, verification, and rollback requirements, use [Deployment and Rollback](docs/final-closeout/DEPLOYMENT_AND_ROLLBACK.md).

## Documentation index

### Project and acceptance

- [Project Status](docs/final-closeout/PROJECT_STATUS.md)
- [Project Acceptance](docs/final-closeout/PROJECT_ACCEPTANCE.md)

### Architecture and security

- [Architecture](docs/final-closeout/ARCHITECTURE.md)
- [Security and Data Boundaries](docs/final-closeout/SECURITY_AND_DATA_BOUNDARIES.md)
- [Known Limitations](docs/final-closeout/KNOWN_LIMITATIONS.md)

### Installation and operations

- [Administrator Guide](docs/final-closeout/ADMINISTRATOR_GUIDE.md)
- [Plugin Integration](docs/final-closeout/PLUGIN_INTEGRATION.md)
- [Deployment and Rollback](docs/final-closeout/DEPLOYMENT_AND_ROLLBACK.md)
- [Operations Runbook](docs/final-closeout/OPERATIONS_RUNBOOK.md)
- [Startup Environment Hardening](docs/final-closeout/STARTUP_ENVIRONMENT_HARDENING.md)

### Librarian and patron workflows

- [Librarian Guide](docs/final-closeout/LIBRARIAN_GUIDE.md)
- [Patron Workflow](docs/final-closeout/PATRON_WORKFLOW.md)
- [Digital Lifecycle Guide](docs/final-closeout/DIGITAL_LIFECYCLE_GUIDE.md)

### Testing and reports

- [Testing Summary](docs/final-closeout/TESTING_SUMMARY.md)
- [Reports Guide](docs/final-closeout/REPORTS_GUIDE.md)

### Release and publication

- [Release Notes](docs/final-closeout/RELEASE_NOTES.md)
- [Publication Manifest](docs/final-closeout/PUBLICATION_MANIFEST.md)

## Official repositories and release

- [Digital Circulation plugin v0.4.3 release](https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/releases/tag/v0.4.3)
- [Student Portal canonical branch](https://github.com/naeemhck/Ebook_issuing/tree/feature/phase5-authoritative-loan-lifecycle)

## Important security note

- Production `.env` files are not included in this repository.
- Credentials must be transferred separately through an approved secure channel.
- Protected PDFs must not be placed in public portal folders.
- Manual SQL must not be used for Digital Circulation lifecycle operations.

Environment files, database exports, raw logs, patron data, protected-content paths, and operational backups are private artifacts. Use normal portal and plugin interfaces for lifecycle work.
