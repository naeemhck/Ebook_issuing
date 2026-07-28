-- Phase 3B schema foundation: plugin loan shadow identity + authority isolation.
-- Does not create plugin-backed rows and does not enable reader access for them.

CREATE TYPE "IssueAuthority" AS ENUM ('LOCAL', 'KOHA_PLUGIN');

ALTER TYPE "IssueStatus" ADD VALUE 'RENEWAL_PENDING';

ALTER TABLE "ebook_issues"
  ADD COLUMN "expired_at" TIMESTAMP(3),
  ADD COLUMN "authority" "IssueAuthority" NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN "plugin_loan_id" INTEGER,
  ADD COLUMN "plugin_request_id" INTEGER,
  ADD COLUMN "row_version" INTEGER;

CREATE UNIQUE INDEX "ebook_issues_plugin_loan_id_key" ON "ebook_issues"("plugin_loan_id");
CREATE INDEX "ebook_issues_authority_idx" ON "ebook_issues"("authority");
CREATE INDEX "ebook_issues_authority_status_idx" ON "ebook_issues"("authority", "status");

ALTER TABLE "ebook_issues"
  ADD CONSTRAINT "ebook_issues_authority_plugin_loan_id_check"
  CHECK (
    ("authority" = 'LOCAL' AND "plugin_loan_id" IS NULL)
    OR
    ("authority" = 'KOHA_PLUGIN' AND "plugin_loan_id" IS NOT NULL)
  );
