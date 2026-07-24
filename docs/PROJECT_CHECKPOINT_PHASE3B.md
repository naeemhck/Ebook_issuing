# Project Checkpoint — Phase 3B

## Repository
- Branch: feature/koha-backed-request-orchestration
- Node: 24.18.0
- Prisma: 6.19.3
- Database: PostgreSQL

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
DIGITAL_CIRCULATION_PLUGIN_LOANS_ENABLED=false

## Validation
- Unit/integration: 387 passed
- E2E run 1: 10/10 passed
- E2E run 2: 10/10 passed
- Lint: passed
- Build: passed
- Prisma migration status: up to date

## Security
- OAuth remains server-side
- Browser cannot select Koha patron ID
- KOHA_PLUGIN loans remain unreadable
- Public reader denial: LOAN_ACCESS_DENIED
- No plugin identities or credentials exposed to browser DTOs

## Remaining
- Production enablement and live portal verification
- Protected-reader entitlement
- Return workflow
- Renewal workflow
- Revocation workflow
- Expiry processing
