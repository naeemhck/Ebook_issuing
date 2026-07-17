import { EbookSource, EbookStatus } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaEbookMetadata } from "../koha/kohaTypes.js";

export async function syncKohaShadow(metadata: KohaEbookMetadata) {
  const common = {
    source: EbookSource.KOHA,
    titleCache: metadata.title,
    storageKey: `koha:${metadata.biblioId}`,
    originalFilename: metadata.originalFilename,
    mimeType: metadata.mimeType,
    fileSizeBytes: BigInt(metadata.fileSizeBytes),
    checksumSha256: metadata.sha256,
    fileUploadedAt: null,
    fileVersion: 0,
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
