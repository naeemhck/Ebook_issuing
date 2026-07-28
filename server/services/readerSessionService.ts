import crypto from "crypto";
import { AccessEventType, AccessResult } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { LendingError } from "./lendingService.js";
import {
  authorizeLoanAccess,
  type MappingValidator,
} from "./loanLifecycleService.js";
import {
  assertVerifiedAuthoritativeEntitlement,
  type VerifiedAuthoritativeEntitlement,
} from "./authoritativeReaderEntitlement.js";

const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export type ReaderAccessOptions = {
  pluginReaderEnabled?: boolean;
  verifiedEntitlement?: VerifiedAuthoritativeEntitlement;
};

export async function createReaderSession(
  issueId: string,
  patronId: string,
  ebookId?: string,
  idleMs = 300000,
  validateMapping?: MappingValidator,
  accessOptions: ReaderAccessOptions = {},
) {
  const access = await authorizeLoanAccess({
    loanId: issueId,
    patronId,
    ebookId,
    validateMapping,
    pluginReaderEnabled: accessOptions.pluginReaderEnabled,
    verifiedEntitlement: accessOptions.verifiedEntitlement,
    assertVerifiedEntitlement: assertVerifiedAuthoritativeEntitlement,
  });
  const issue = access.loan;
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Math.min(Date.now() + idleMs, issue.expiresAt.getTime()));
  await prisma.$transaction([
    prisma.readerSession.create({ data: { issueId, tokenHash: hash(token), expiresAt } }),
    prisma.accessEvent.create({
      data: {
        issueId,
        ebookId: issue.ebookId,
        kohaPatronId: issue.kohaPatronId,
        eventType: AccessEventType.READER_OPENED,
        result: AccessResult.ALLOWED,
      },
    }),
  ]);
  return { token, expiresAt };
}

export async function validateReaderSession(
  token: string,
  patronId: string,
  issueId: string,
  idleMs = 300000,
  validateMapping?: MappingValidator,
  accessOptions: ReaderAccessOptions = {},
) {
  const s = await prisma.readerSession.findUnique({
    where: { tokenHash: hash(token) },
    include: { issue: { include: { ebook: true } } },
  });
  const now = new Date();
  if (!s || s.issueId !== issueId || s.revokedAt || s.expiresAt <= now) {
    throw new LendingError("READER_SESSION_EXPIRED", 403, "Reader access has expired.");
  }
  const access = await authorizeLoanAccess({
    loanId: issueId,
    patronId,
    now,
    validateMapping,
    pluginReaderEnabled: accessOptions.pluginReaderEnabled,
    verifiedEntitlement: accessOptions.verifiedEntitlement,
    assertVerifiedEntitlement: assertVerifiedAuthoritativeEntitlement,
  });
  if (!s.lastActivityAt || now.getTime() - s.lastActivityAt.getTime() > 30000) {
    s.expiresAt = new Date(Math.min(now.getTime() + idleMs, access.loan.expiresAt.getTime()));
    s.lastActivityAt = now;
    await prisma.readerSession.update({
      where: { id: s.id },
      data: { lastActivityAt: now, expiresAt: s.expiresAt },
    });
  }
  return s;
}
