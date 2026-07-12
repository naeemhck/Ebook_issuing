import { AccessEventType, AccessResult, EbookStatus, IssueStatus, Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { SafePatronUser } from "../koha/kohaTypes.js";
export class LendingError extends Error { constructor(public code: string, public status: number, message: string) { super(message); } }
export async function createIssue(ebookId: string, user: SafePatronUser) {
  for (let attempt = 0; attempt < 3; attempt++) try {
    return await prisma.$transaction(async (tx) => {
      const ebook = await tx.ebook.findUnique({ where: { id: ebookId }, include: { accessPolicy: true } });
      if (!ebook) throw new LendingError("EBOOK_NOT_FOUND", 404, "eBook is not registered.");
      if (ebook.status !== EbookStatus.ACTIVE) throw new LendingError("EBOOK_NOT_AVAILABLE", 409, "This eBook is not available for issue.");
      await tx.ebookIssue.updateMany({ where: { ebookId, status: IssueStatus.ACTIVE, expiresAt: { lte: new Date() } }, data: { status: IssueStatus.EXPIRED } });
      const patronId = Number(user.kohaPatronId); if (!Number.isSafeInteger(patronId)) throw new LendingError("INVALID_PATRON", 400, "Koha patron ID is invalid.");
      const existing = await tx.ebookIssue.findFirst({ where: { ebookId, kohaPatronId: patronId, status: IssueStatus.ACTIVE } }); if (existing) return existing;
      const count = await tx.ebookIssue.count({ where: { ebookId, status: IssueStatus.ACTIVE, expiresAt: { gt: new Date() } } });
      if (count >= ebook.maxConcurrentLoans) throw new LendingError("NO_LICENSE_AVAILABLE", 409, "No digital copy is currently available.");
      const departments = ebook.accessPolicy?.allowedDepartments ?? ["All"];
      if (!departments.includes("All") && !departments.includes(user.department)) throw new LendingError("FORBIDDEN", 403, "Your department is not permitted by this eBook's access policy.");
      const issue = await tx.ebookIssue.create({ data: { ebookId, kohaPatronId: patronId, patronNameSnapshot: `${user.firstname} ${user.surname}`.trim(), patronCategoryCodeSnapshot: user.categoryCode, departmentSnapshot: user.department, branchCodeSnapshot: user.branchCode, expiresAt: new Date(Date.now() + (ebook.accessPolicy?.loanDays ?? ebook.loanDays) * 86400000) } });
      await tx.accessEvent.create({ data: { issueId: issue.id, ebookId, kohaPatronId: patronId, eventType: AccessEventType.ISSUE_CREATED, result: AccessResult.ALLOWED } }); return issue;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e: any) { if (e?.code === "P2034" && attempt < 2) continue; throw e; }
  throw new LendingError("TRANSACTION_FAILED", 503, "Issue creation could not be completed.");
}
export async function closeIssue(id: string, user: any) { return prisma.$transaction(async (tx) => { const issue = await tx.ebookIssue.findUnique({ where: { id } }); if (!issue) throw new LendingError("ISSUE_NOT_FOUND", 404, "Issue not found."); if (user.role === "PATRON" && issue.kohaPatronId !== Number(user.kohaPatronId)) throw new LendingError("ISSUE_NOT_OWNED", 403, "This issue belongs to another patron."); if (issue.status !== IssueStatus.ACTIVE) return issue; const now = new Date(); const updated = await tx.ebookIssue.update({ where: { id }, data: { status: IssueStatus.RETURNED, returnedAt: now } }); await tx.readerSession.updateMany({ where: { issueId: id, revokedAt: null }, data: { revokedAt: now } }); await tx.accessEvent.create({ data: { issueId: id, ebookId: issue.ebookId, kohaPatronId: issue.kohaPatronId, eventType: AccessEventType.ISSUE_RETURNED, result: AccessResult.ALLOWED } }); return updated; }); }
