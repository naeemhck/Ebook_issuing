import { EbookStatus } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaEbookMetadata } from "../koha/kohaTypes.js";

export async function syncKohaShadow(metadata: KohaEbookMetadata) {
  const common = {
    titleCache: metadata.title,
    originalFilename: metadata.originalFilename,
    mimeType: metadata.mimeType,
    fileSizeBytes: BigInt(metadata.fileSizeBytes),
    checksumSha256: metadata.sha256,
    kohaUploadIdCache: metadata.uploadId,
    kohaVerifiedAt: new Date(),
    downloadAllowed: false,
    status: EbookStatus.ACTIVE
  } as const;
  return prisma.ebook.upsert({
    where: { kohaBiblioId: metadata.biblioId },
    create: { kohaBiblioId: metadata.biblioId, ...common },
    update: common,
    include: { accessPolicy: true }
  });
}
