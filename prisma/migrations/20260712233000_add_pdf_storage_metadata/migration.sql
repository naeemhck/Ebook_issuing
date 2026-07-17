ALTER TABLE "ebooks" ADD COLUMN "file_uploaded_at" TIMESTAMP(3), ADD COLUMN "file_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ebooks" ADD CONSTRAINT "ebooks_nonnegative_file_version" CHECK ("file_version" >= 0);
