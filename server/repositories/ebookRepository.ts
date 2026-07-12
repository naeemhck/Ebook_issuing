import { AuditAction, EbookStatus, Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "../db/prisma.js";
export const includePolicy = { accessPolicy: true } as const;
export const ebookRepository = {
  list: () => prisma.ebook.findMany({ where: { status: { not: EbookStatus.ARCHIVED } }, include: includePolicy, orderBy: { createdAt: "desc" } }),
  get: (id: string) => prisma.ebook.findFirst({ where: { OR: [{ id }, ...(/^\d+$/.test(id) ? [{ kohaBiblioId: Number(id) }] : [])] }, include: includePolicy }),
  create: async (data: Prisma.EbookCreateInput, actor: string) => prisma.$transaction(async (tx) => { const ebook = await tx.ebook.create({ data, include: includePolicy }); await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.EBOOK_CREATED, entityType: "Ebook", entityId: ebook.id, details: { kohaBiblioId: ebook.kohaBiblioId } } }); return ebook; }),
  update: async (id: string, data: Prisma.EbookUpdateInput, actor: string) => prisma.$transaction(async (tx) => { const ebook = await tx.ebook.update({ where: { id }, data, include: includePolicy }); await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.EBOOK_UPDATED, entityType: "Ebook", entityId: id } }); return ebook; }),
  archive: async (id: string, actor: string) => prisma.$transaction(async (tx) => { const ebook = await tx.ebook.update({ where: { id }, data: { status: EbookStatus.ARCHIVED }, include: includePolicy }); await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.EBOOK_DELETED, entityType: "Ebook", entityId: id } }); return ebook; })
};
export type Tx = Prisma.TransactionClient;
