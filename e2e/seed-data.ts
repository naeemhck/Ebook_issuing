import fs from "node:fs/promises";
import path from "node:path";
import { EbookStatus, IssueStatus } from "@prisma/client";
import { prisma } from "../server/db/prisma.js";

export const ids = {
  progressEbook: "10000000-0000-4000-8000-000000000001", newEbook: "10000000-0000-4000-8000-000000000002",
  expiredEbook: "10000000-0000-4000-8000-000000000003", returnedEbook: "10000000-0000-4000-8000-000000000004",
  otherEbook: "10000000-0000-4000-8000-000000000005", progressLoan: "20000000-0000-4000-8000-000000000001",
  newLoan: "20000000-0000-4000-8000-000000000002", expiredLoan: "20000000-0000-4000-8000-000000000003",
  returnedLoan: "20000000-0000-4000-8000-000000000004", otherLoan: "20000000-0000-4000-8000-000000000005"
} as const;

const pdf = Buffer.from("JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDIwMF0+PmVuZG9iagp0cmFpbGVyPDwvUm9vdCAxIDAgUj4+CiUlRU9GCg==", "base64");

export async function resetE2eData() {
  const storageRoot = process.env.PDF_STORAGE_ROOT!;
  await fs.mkdir(storageRoot, { recursive: true });
  await fs.writeFile(path.join(storageRoot, "e2e.pdf"), pdf);
  await prisma.$transaction([
    prisma.downloadLog.deleteMany(), prisma.accessEvent.deleteMany(), prisma.readingProgress.deleteMany(),
    prisma.readerSession.deleteMany(), prisma.ebookAccessRequest.deleteMany(), prisma.ebookIssue.deleteMany(), prisma.ebook.deleteMany(),
    prisma.accessPolicy.deleteMany(), prisma.adminAuditLog.deleteMany()
  ]);
  const policy = await prisma.accessPolicy.create({ data: { name: "e2e-policy", loanDays: 7, maxActiveLoans: 10, allowedDepartments: ["All"] } });
  const books = [
    [ids.progressEbook, 101, "Progress Book", "Test Author"], [ids.newEbook, 102, "Unread Book", "Second Author"],
    [ids.expiredEbook, 103, "Expired Book", "Archive Author"], [ids.returnedEbook, 104, "Returned Book", "History Author"],
    [ids.otherEbook, 105, "Other Patron Book", "Private Author"]
  ] as const;
  for (const [id, kohaBiblioId, titleCache, authorCache] of books) await prisma.ebook.create({ data: {
    id, kohaBiblioId, titleCache, authorCache, storageKey: "e2e.pdf", originalFilename: "e2e.pdf",
    mimeType: "application/pdf", fileSizeBytes: BigInt(pdf.length), fileVersion: 1, status: EbookStatus.ACTIVE, accessPolicyId: policy.id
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
  await prisma.readingProgress.create({ data: { issueId: ids.progressLoan, locationType: "PAGE", locationValue: "12", totalSeconds: 125, lastOpenedAt: new Date() } });
}
