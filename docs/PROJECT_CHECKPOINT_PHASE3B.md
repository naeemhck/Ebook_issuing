# Project Checkpoint — Phase 3B

## Repository
- Branch: `feature/koha-backed-request-orchestration`
- Foundation commit: `84881d3`
- Node: 24.18.0
- npm: 11.16.0
- Prisma: 6.19.3
- Database: PostgreSQL 15+ (local 17 / CI 16)

## Teammate handoff
See [`docs/TEAMMATE_HANDOFF.md`](./TEAMMATE_HANDOFF.md) for clone/setup, environment names, trust boundaries, continuation workflow, and troubleshooting.

## Related plugin
- Repository: https://github.com/naeemhck/Koha_Digital_Circulation_Plugin
- Branch: `feature/phase2c-loan-issuance-foundation`
- Release: [v0.2.0-rc7](https://github.com/naeemhck/Koha_Digital_Circulation_Plugin/releases/tag/v0.2.0-rc7)
- Plugin version: 0.2.0
- EbookContent: 0.1.2

## Completed
- KOHA_PLUGIN loan-shadow authority model
- Unique plugin loan identity
- RENEWAL_PENDING status support
- Reader-access isolation
- Authoritative Koha loan-read client
- Strict upstream validation
- Multi-page retrieval
- Transactional and idempotent loan synchronization
- My Loans integration behind a default-false feature flag

## Feature Flag
`DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false`

Also: `DIGITAL_CIRCULATION_PLUGIN_REQUESTS_ENABLED=false` (request orchestration; independent).

## Migration
`prisma/migrations/20260725120000_add_plugin_loan_shadow_fields`

## Validation (verified checkpoint)
- Unit/integration: 387 passed
- E2E run 1: 10/10 passed
- E2E run 2: 10/10 passed
- Lint: passed
- Build: passed
- Prisma migration status: up to date
- No skipped DB tests at the verified checkpoint

## Security
- OAuth remains server-side
- Browser cannot select Koha patron ID
- KOHA_PLUGIN loans remain unreadable
- Public reader denial: `LOAN_ACCESS_DENIED`
- No plugin identities or credentials exposed to browser DTOs

## Live-data limitation
Earlier local portal DB had zero `EbookAccessRequest` / `EbookIssue` rows and no correlation for historical plugin request 7. Do not reconstruct request 7 with SQL. Continue with a fresh portal request workflow.

## Remaining
- Controlled local live portal synchronization verification (fresh request)
- Protected-reader entitlement
- Return workflow
- Renewal workflow
- Revocation workflow
- Expiry processing
- Production portal service architecture / deployment documentation
