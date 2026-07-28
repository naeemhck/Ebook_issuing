import { AccessEventType, AccessResult, IssueAuthority, IssueStatus } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export function startIssueExpiryJob(intervalMs: number) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      // Only LOCAL loans are expired by the portal job. KOHA_PLUGIN shadows remain plugin-authoritative.
      const stale = await prisma.ebookIssue.findMany({
        where: { authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { lte: now } },
        select: { id: true, ebookId: true, kohaPatronId: true }
      });
      if (stale.length) {
        await prisma.$transaction(async tx => {
          const ids = stale.map(i => i.id);
          await tx.ebookIssue.updateMany({
            where: { id: { in: ids }, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE },
            data: { status: IssueStatus.EXPIRED, expiredAt: now }
          });
          await tx.readerSession.updateMany({ where: { issueId: { in: ids }, revokedAt: null }, data: { revokedAt: now } });
          await tx.accessEvent.createMany({
            data: stale.map(i => ({
              issueId: i.id,
              ebookId: i.ebookId,
              kohaPatronId: i.kohaPatronId,
              eventType: AccessEventType.ISSUE_EXPIRED,
              result: AccessResult.ALLOWED
            }))
          });
        });
      }
      if (stale.length) console.info(`Expired ${stale.length} digital issue(s).`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return { run, stop: () => clearInterval(timer) };
}
