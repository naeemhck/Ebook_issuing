DROP INDEX IF EXISTS "ebook_access_requests_one_pending_per_patron_ebook";

CREATE UNIQUE INDEX "ebook_access_requests_one_pending_per_patron_ebook"
ON "ebook_access_requests"("koha_patron_id", "ebook_id")
WHERE "status" = 'PENDING' AND "issue_id" IS NULL;
