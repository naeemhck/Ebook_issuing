-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EbookStatus" AS ENUM ('DRAFT', 'ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'RETURNED', 'REVOKED');

-- CreateEnum
CREATE TYPE "AccessResult" AS ENUM ('ALLOWED', 'DENIED');

-- CreateEnum
CREATE TYPE "AccessEventType" AS ENUM ('ISSUE_CREATED', 'READER_OPENED', 'READER_DENIED', 'ISSUE_RETURNED', 'ISSUE_EXPIRED', 'ISSUE_REVOKED', 'DOWNLOAD_ATTEMPTED', 'PROGRESS_UPDATED');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('EBOOK_CREATED', 'EBOOK_UPDATED', 'EBOOK_DELETED', 'EBOOK_ACTIVATED', 'EBOOK_SUSPENDED', 'ISSUE_REVOKED', 'POLICY_CREATED', 'POLICY_UPDATED', 'POLICY_DELETED');

-- CreateTable
CREATE TABLE "ebooks" (
    "id" TEXT NOT NULL,
    "koha_biblio_id" INTEGER NOT NULL,
    "title_cache" TEXT,
    "author_cache" TEXT,
    "year_cache" INTEGER,
    "isbn_cache" TEXT,
    "pages_cache" INTEGER,
    "storage_key" TEXT NOT NULL,
    "original_filename" TEXT,
    "mime_type" TEXT NOT NULL DEFAULT 'application/pdf',
    "file_size_bytes" BIGINT,
    "checksum_sha256" TEXT,
    "loan_days" INTEGER NOT NULL DEFAULT 14,
    "max_concurrent_loans" INTEGER NOT NULL DEFAULT 1,
    "max_renewals" INTEGER NOT NULL DEFAULT 0,
    "download_allowed" BOOLEAN NOT NULL DEFAULT false,
    "status" "EbookStatus" NOT NULL DEFAULT 'ACTIVE',
    "access_policy_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ebooks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_policies" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "allowed_category_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allowed_branch_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allowed_departments" TEXT[] DEFAULT ARRAY['All']::TEXT[],
    "loan_days" INTEGER NOT NULL,
    "max_active_loans" INTEGER NOT NULL DEFAULT 1,
    "renewal_allowed" BOOLEAN NOT NULL DEFAULT false,
    "download_allowed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ebook_issues" (
    "id" TEXT NOT NULL,
    "ebook_id" TEXT NOT NULL,
    "koha_patron_id" INTEGER NOT NULL,
    "patron_name_snapshot" TEXT,
    "patron_category_code_snapshot" TEXT,
    "department_snapshot" TEXT,
    "branch_code_snapshot" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "returned_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "renewal_count" INTEGER NOT NULL DEFAULT 0,
    "status" "IssueStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ebook_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reader_sessions" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "last_activity_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reader_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reading_progress" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "location_type" TEXT NOT NULL,
    "location_value" TEXT NOT NULL,
    "total_seconds" INTEGER NOT NULL DEFAULT 0,
    "last_opened_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reading_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_events" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT,
    "ebook_id" TEXT,
    "koha_patron_id" INTEGER,
    "event_type" "AccessEventType" NOT NULL,
    "result" "AccessResult" NOT NULL,
    "reason_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "download_logs" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL,
    "reason_code" TEXT,
    "downloaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address_hash" TEXT,

    CONSTRAINT "download_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" TEXT NOT NULL,
    "actor_username" TEXT NOT NULL,
    "action" "AuditAction" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ebooks_koha_biblio_id_key" ON "ebooks"("koha_biblio_id");

-- CreateIndex
CREATE INDEX "ebooks_status_idx" ON "ebooks"("status");

-- CreateIndex
CREATE UNIQUE INDEX "access_policies_name_key" ON "access_policies"("name");

-- CreateIndex
CREATE INDEX "ebook_issues_koha_patron_id_idx" ON "ebook_issues"("koha_patron_id");

-- CreateIndex
CREATE INDEX "ebook_issues_ebook_id_idx" ON "ebook_issues"("ebook_id");

-- CreateIndex
CREATE INDEX "ebook_issues_status_idx" ON "ebook_issues"("status");

-- CreateIndex
CREATE INDEX "ebook_issues_expires_at_idx" ON "ebook_issues"("expires_at");

-- CreateIndex
CREATE INDEX "ebook_issues_koha_patron_id_status_idx" ON "ebook_issues"("koha_patron_id", "status");

-- CreateIndex
CREATE INDEX "ebook_issues_ebook_id_status_idx" ON "ebook_issues"("ebook_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "reader_sessions_token_hash_key" ON "reader_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "reader_sessions_issue_id_idx" ON "reader_sessions"("issue_id");

-- CreateIndex
CREATE INDEX "reader_sessions_expires_at_idx" ON "reader_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "reading_progress_issue_id_key" ON "reading_progress"("issue_id");

-- CreateIndex
CREATE INDEX "access_events_issue_id_idx" ON "access_events"("issue_id");

-- CreateIndex
CREATE INDEX "access_events_ebook_id_idx" ON "access_events"("ebook_id");

-- CreateIndex
CREATE INDEX "access_events_koha_patron_id_idx" ON "access_events"("koha_patron_id");

-- CreateIndex
CREATE INDEX "access_events_created_at_idx" ON "access_events"("created_at");

-- CreateIndex
CREATE INDEX "access_events_event_type_idx" ON "access_events"("event_type");

-- CreateIndex
CREATE INDEX "download_logs_issue_id_idx" ON "download_logs"("issue_id");

-- CreateIndex
CREATE INDEX "download_logs_downloaded_at_idx" ON "download_logs"("downloaded_at");

-- CreateIndex
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "ebooks" ADD CONSTRAINT "ebooks_access_policy_id_fkey" FOREIGN KEY ("access_policy_id") REFERENCES "access_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ebook_issues" ADD CONSTRAINT "ebook_issues_ebook_id_fkey" FOREIGN KEY ("ebook_id") REFERENCES "ebooks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_sessions" ADD CONSTRAINT "reader_sessions_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "ebook_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "ebook_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "ebook_issues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_ebook_id_fkey" FOREIGN KEY ("ebook_id") REFERENCES "ebooks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "download_logs" ADD CONSTRAINT "download_logs_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "ebook_issues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Constraints Prisma cannot express directly.
ALTER TABLE "ebooks" ADD CONSTRAINT "ebooks_positive_loan_days" CHECK ("loan_days" > 0);
ALTER TABLE "ebooks" ADD CONSTRAINT "ebooks_positive_concurrency" CHECK ("max_concurrent_loans" > 0);
ALTER TABLE "ebooks" ADD CONSTRAINT "ebooks_nonnegative_renewals" CHECK ("max_renewals" >= 0);
ALTER TABLE "access_policies" ADD CONSTRAINT "policies_positive_values" CHECK ("loan_days" > 0 AND "max_active_loans" > 0);
ALTER TABLE "ebook_issues" ADD CONSTRAINT "issues_valid_dates" CHECK ("expires_at" > "issued_at");
ALTER TABLE "ebook_issues" ADD CONSTRAINT "issues_nonnegative_renewals" CHECK ("renewal_count" >= 0);
CREATE UNIQUE INDEX "unique_active_issue_per_patron_ebook" ON "ebook_issues" ("ebook_id", "koha_patron_id") WHERE "status" = 'ACTIVE';

-- Migration-managed connect-pg-simple session table.
CREATE TABLE "portal_sessions" (
  "sid" varchar NOT NULL PRIMARY KEY,
  "sess" json NOT NULL,
  "expire" timestamp(6) NOT NULL
);
CREATE INDEX "portal_sessions_expire_idx" ON "portal_sessions" ("expire");
