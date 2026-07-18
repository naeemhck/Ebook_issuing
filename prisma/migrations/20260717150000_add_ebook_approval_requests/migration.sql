CREATE TYPE "EbookRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

ALTER TYPE "AuditAction" ADD VALUE 'EBOOK_REQUEST_APPROVED';
ALTER TYPE "AuditAction" ADD VALUE 'EBOOK_REQUEST_REJECTED';

CREATE TABLE "ebook_access_requests" (
    "id" TEXT NOT NULL,
    "koha_patron_id" INTEGER NOT NULL,
    "patron_cardnumber_snapshot" TEXT NOT NULL,
    "patron_name_snapshot" TEXT,
    "patron_category_code_snapshot" TEXT,
    "department_snapshot" TEXT,
    "branch_code_snapshot" TEXT,
    "ebook_id" TEXT NOT NULL,
    "issue_id" TEXT,
    "status" "EbookRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMP(3),
    "approved_by" TEXT,
    "rejected_at" TIMESTAMP(3),
    "rejected_by" TEXT,
    "rejection_reason" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ebook_access_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ebook_access_requests_issue_id_key" ON "ebook_access_requests"("issue_id");
CREATE UNIQUE INDEX "ebook_access_requests_one_pending_per_patron_ebook" ON "ebook_access_requests"("koha_patron_id", "ebook_id") WHERE "status" = 'PENDING';
CREATE INDEX "ebook_access_requests_koha_patron_id_status_idx" ON "ebook_access_requests"("koha_patron_id", "status");
CREATE INDEX "ebook_access_requests_ebook_id_status_idx" ON "ebook_access_requests"("ebook_id", "status");
CREATE INDEX "ebook_access_requests_status_requested_at_idx" ON "ebook_access_requests"("status", "requested_at");
ALTER TABLE "ebook_access_requests" ADD CONSTRAINT "ebook_access_requests_ebook_id_fkey" FOREIGN KEY ("ebook_id") REFERENCES "ebooks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ebook_access_requests" ADD CONSTRAINT "ebook_access_requests_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "ebook_issues"("id") ON DELETE SET NULL ON UPDATE CASCADE;
