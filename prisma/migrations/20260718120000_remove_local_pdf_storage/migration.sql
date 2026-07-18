-- Legacy local-only rows are denied until a current Koha metadata validation
-- remaps and reactivates them through syncKohaShadow.
UPDATE "ebooks" SET "status" = 'SUSPENDED' WHERE "source" = 'LOCAL';

DROP INDEX IF EXISTS "ebooks_source_idx";
ALTER TABLE "ebooks"
  DROP COLUMN "source",
  DROP COLUMN "storage_key",
  DROP COLUMN "file_uploaded_at",
  DROP COLUMN "file_version";
DROP TYPE "EbookSource";
