import { writeFileSync } from "node:fs";
import { EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import { prisma } from "../server/db/prisma.js";

export const ids = {
  progressEbook: "10000000-0000-4000-8000-000000000001", newEbook: "10000000-0000-4000-8000-000000000002",
  expiredEbook: "10000000-0000-4000-8000-000000000003", returnedEbook: "10000000-0000-4000-8000-000000000004",
  otherEbook: "10000000-0000-4000-8000-000000000005",
  pluginEbook: "10000000-0000-4000-8000-000000000006",
  progressLoan: "20000000-0000-4000-8000-000000000001",
  newLoan: "20000000-0000-4000-8000-000000000002", expiredLoan: "20000000-0000-4000-8000-000000000003",
  returnedLoan: "20000000-0000-4000-8000-000000000004", otherLoan: "20000000-0000-4000-8000-000000000005",
  pluginLoan: "20000000-0000-4000-8000-000000000006",
  pluginRequest: "30000000-0000-4000-8000-000000000006",
} as const;

/** Fixed timestamps shared by the local KOHA_PLUGIN shadow and simulated upstream loan. */
export const pluginLoanClock = {
  startedAt: "2026-07-24T12:00:00.000Z",
  dueAt: "2026-08-07T12:00:00.000Z",
};

export function writeSimulatedDigitalLoans(patronLoans: Record<string, unknown[]>) {
  const path = process.env.E2E_SIMULATED_DIGITAL_LOANS_PATH || `${process.cwd()}/e2e/.simulated-digital-loans.json`;
  writeFileSync(path, JSON.stringify(patronLoans, null, 2));
}

export function pluginUpstreamLoan(overrides: Record<string, unknown> = {}) {
  return {
    loan_id: 2,
    request_id: 8,
    portal_request_id: ids.pluginRequest,
    patron_id: 1,
    biblio_id: 106,
    status: "ACTIVE",
    started_at: pluginLoanClock.startedAt,
    due_at: pluginLoanClock.dueAt,
    returned_at: null,
    revoked_at: null,
    expired_at: null,
    renewal_count: 0,
    row_version: 1,
    created_at: pluginLoanClock.startedAt,
    updated_at: pluginLoanClock.startedAt,
    ...overrides,
  };
}

export async function resetE2eData() {
  await prisma.$transaction([
    prisma.downloadLog.deleteMany(), prisma.accessEvent.deleteMany(), prisma.readingProgress.deleteMany(),
    prisma.readerSession.deleteMany(), prisma.ebookAccessRequest.deleteMany(), prisma.ebookIssue.deleteMany(), prisma.ebook.deleteMany(),
    prisma.accessPolicy.deleteMany(), prisma.adminAuditLog.deleteMany()
  ]);
  const policy = await prisma.accessPolicy.create({ data: { name: "e2e-policy", loanDays: 7, maxActiveLoans: 10, allowedDepartments: ["All"] } });
  const books = [
    [ids.progressEbook, 101, "Progress Book", "Test Author"], [ids.newEbook, 102, "Unread Book", "Second Author"],
    [ids.expiredEbook, 103, "Expired Book", "Archive Author"], [ids.returnedEbook, 104, "Returned Book", "History Author"],
    [ids.otherEbook, 105, "Other Patron Book", "Private Author"],
    [ids.pluginEbook, 106, "Plugin Shadow Book", "Plugin Author"],
  ] as const;
  for (const [id, kohaBiblioId, titleCache, authorCache] of books) await prisma.ebook.create({ data: {
    id, kohaBiblioId, titleCache, authorCache, originalFilename: "simulated.pdf", mimeType: "application/pdf",
    fileSizeBytes: BigInt(1024), checksumSha256: "0".repeat(64), kohaUploadIdCache: kohaBiblioId,
    kohaVerifiedAt: new Date(), status: EbookStatus.ACTIVE, accessPolicyId: policy.id
  } });
  const now = Date.now();
  const issue = (id: string, ebookId: string, patron: number, status: IssueStatus, issued: number, expires: number, returnedAt?: Date) => prisma.ebookIssue.create({ data: {
    id, ebookId, kohaPatronId: patron, patronNameSnapshot: patron === 1 ? "Farhan Naeem" : "Sarah Ahmed",
    status, issuedAt: new Date(issued), expiresAt: new Date(expires), returnedAt
  } });
  await issue(ids.progressLoan, ids.progressEbook, 1, IssueStatus.ACTIVE, now - 86_400_000, now + 6 * 86_400_000);
  await issue(ids.newLoan, ids.newEbook, 1, IssueStatus.ACTIVE, now - 43_200_000, now + 7 * 86_400_000);
  await issue(ids.expiredLoan, ids.expiredEbook, 1, IssueStatus.EXPIRED, now - 10 * 86_400_000, now - 86_400_000);
  await issue(ids.returnedLoan, ids.returnedEbook, 1, IssueStatus.RETURNED, now - 8 * 86_400_000, now + 2 * 86_400_000, new Date(now - 86_400_000));
  await issue(ids.otherLoan, ids.otherEbook, 3, IssueStatus.ACTIVE, now - 86_400_000, now + 6 * 86_400_000);
  await prisma.ebookIssue.create({
    data: {
      id: ids.pluginLoan,
      ebookId: ids.pluginEbook,
      kohaPatronId: 1,
      patronNameSnapshot: "Farhan Naeem",
      status: IssueStatus.ACTIVE,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 2,
      pluginRequestId: 8,
      rowVersion: 1,
      issuedAt: new Date(pluginLoanClock.startedAt),
      expiresAt: new Date(pluginLoanClock.dueAt),
    },
  });
  await prisma.ebookAccessRequest.create({
    data: {
      id: ids.pluginRequest,
      kohaPatronId: 1,
      patronCardnumberSnapshot: "student123",
      patronNameSnapshot: "Farhan Naeem",
      ebookId: ids.pluginEbook,
      issueId: ids.pluginLoan,
      status: "APPROVED",
      approvedAt: new Date(pluginLoanClock.startedAt),
    },
  });
  await prisma.readingProgress.create({ data: { issueId: ids.progressLoan, locationType: "PAGE", locationValue: "12", totalSeconds: 125, lastOpenedAt: new Date() } });
  writeSimulatedDigitalLoans({});
}
