import { AccessEventType, AccessResult, EbookStatus, IssueAuthority, IssueStatus, Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { SafePatronUser } from "../koha/kohaTypes.js";
import { returnLoan } from "./loanLifecycleService.js";
export class LendingError extends Error { constructor(public code: string, public status: number, message: string) { super(message); } }
export async function createIssueInTransaction(tx: Prisma.TransactionClient, ebookId: string, user: SafePatronUser) {
  const ebook = await tx.ebook.findUnique({ where: { id: ebookId }, include: { accessPolicy: true } });
  if (!ebook) throw new LendingError("EBOOK_NOT_FOUND", 404, "eBook is not registered.");
  if (ebook.status !== EbookStatus.ACTIVE) throw new LendingError("EBOOK_NOT_AVAILABLE", 409, "This eBook is not available for issue.");
  const now = new Date();
  // Local issuance only considers LOCAL authority rows. Plugin shadows never consume local licenses.
  await tx.ebookIssue.updateMany({ where: { ebookId, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { lte: now } }, data: { status: IssueStatus.EXPIRED, expiredAt: now } });
  const patronId = Number(user.kohaPatronId); if (!Number.isSafeInteger(patronId)) throw new LendingError("INVALID_PATRON", 400, "Koha patron ID is invalid.");
  const existing = await tx.ebookIssue.findFirst({ where: { ebookId, kohaPatronId: patronId, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { gt: now } } }); if (existing) return existing;
  const count = await tx.ebookIssue.count({ where: { ebookId, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { gt: now } } });
  if (count >= ebook.maxConcurrentLoans) throw new LendingError("NO_LICENSE_AVAILABLE", 409, "No digital copy is currently available.");
  const departments = ebook.accessPolicy?.allowedDepartments ?? ["All"];
  if (!departments.includes("All") && !departments.includes(user.department)) throw new LendingError("FORBIDDEN", 403, "Your department is not permitted by this eBook's access policy.");
  const issue = await tx.ebookIssue.create({ data: { ebookId, kohaPatronId: patronId, patronNameSnapshot: `${user.firstname} ${user.surname}`.trim(), patronCategoryCodeSnapshot: user.categoryCode, departmentSnapshot: user.department, branchCodeSnapshot: user.branchCode, expiresAt: new Date(now.getTime() + (ebook.accessPolicy?.loanDays ?? ebook.loanDays) * 86400000), authority: IssueAuthority.LOCAL } });
  await tx.accessEvent.create({ data: { issueId: issue.id, ebookId, kohaPatronId: patronId, eventType: AccessEventType.ISSUE_CREATED, result: AccessResult.ALLOWED } }); return issue;
}
export async function createIssue(ebookId: string, user: SafePatronUser) {
  for (let attempt = 0; attempt < 3; attempt++) try {
    return await prisma.$transaction(tx => createIssueInTransaction(tx, ebookId, user), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e: any) { if (e?.code === "P2034" && attempt < 2) continue; throw e; }
  throw new LendingError("TRANSACTION_FAILED", 503, "Issue creation could not be completed.");
}
export async function closeIssue(id: string, user: any) {
  const result = await returnLoan({ loanId: id, patronId: user.kohaPatronId, allowLibrarian: user.role === "LIBRARIAN" });
  return result.loan;
}
