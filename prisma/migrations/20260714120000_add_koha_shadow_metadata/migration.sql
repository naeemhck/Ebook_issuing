CREATE TYPE "EbookSource" AS ENUM ('LOCAL', 'KOHA');

ALTER TABLE "ebooks"
  ADD COLUMN "source" "EbookSource" NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN "koha_upload_id_cache" INTEGER,
  ADD COLUMN "koha_verified_at" TIMESTAMP(3);

CREATE INDEX "ebooks_source_idx" ON "ebooks"("source");
