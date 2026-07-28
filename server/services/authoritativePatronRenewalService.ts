import { randomUUID } from "node:crypto";
import { IssueAuthority, IssueStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import { digitalCirculationTimestampDate } from "../koha/digitalCirculationTimestamps.js";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import {
  AUTHORITATIVE_LOAN_PAGE_CAP,
  AUTHORITATIVE_LOAN_PER_PAGE,
} from "./digitalLoanSyncService.js";
import {
  LoanAccessError,
  effectiveLoanStatus,
  normalizedLoan,
  type BrowserLoan,
  type LoanRecord,
} from "./loanLifecycleService.js";

type Dependencies = {
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans" | "renewLoan">;
  db?: PrismaClient;
  randomUUID?: () => string;
  now?: Date;
  pluginRenewalsEnabled: boolean;
  maximumRenewals?: number;
};

function fail(code: string, status: number, message: string): never {
  throw new LoanAccessError(code, status, message, "AUTHORITATIVE_ACCESS_NOT_ENABLED");
}

async function listAll(
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans">,
  patronId: number,
  createId: () => string,
) {
  const first = await client.listPatronDigitalLoans({ patronId, page: 1, perPage: AUTHORITATIVE_LOAN_PER_PAGE, correlationId: createId() });
  if (first.ok === false) fail("DIGITAL_CIRCULATION_UNAVAILABLE", first.retryable ? 503 : 502, "Digital circulation is temporarily unavailable.");
  if (first.response.pagination.total_pages > AUTHORITATIVE_LOAN_PAGE_CAP) fail("INVALID_UPSTREAM_RESPONSE", 502, "The authoritative loan response is invalid.");
  const loans = [...first.response.loans];
  const seen = new Set(loans.map(loan => loan.loan_id));
  if (seen.size !== loans.length) fail("INVALID_UPSTREAM_RESPONSE", 502, "The authoritative loan response is invalid.");
  for (let page = 2; page <= first.response.pagination.total_pages; page += 1) {
    const next = await client.listPatronDigitalLoans({ patronId, page, perPage: AUTHORITATIVE_LOAN_PER_PAGE, correlationId: createId() });
    if (next.ok === false || next.response.pagination.total !== first.response.pagination.total) fail("DIGITAL_CIRCULATION_UNAVAILABLE", 503, "Digital circulation is temporarily unavailable.");
    for (const loan of next.response.loans) {
      if (seen.has(loan.loan_id)) fail("INVALID_UPSTREAM_RESPONSE", 502, "The authoritative loan response is invalid.");
      seen.add(loan.loan_id);
      loans.push(loan);
    }
  }
  if (loans.length !== first.response.pagination.total) fail("INVALID_UPSTREAM_RESPONSE", 502, "The authoritative loan response is invalid.");
  return loans;
}

function matches(
  loan: KohaDigitalLoan,
  expected: { pluginLoanId: number; pluginRequestId: number; portalRequestId: string; patronId: number; biblioId: number },
) {
  return loan.loan_id === expected.pluginLoanId
    && loan.request_id === expected.pluginRequestId
    && loan.portal_request_id === expected.portalRequestId
    && loan.patron_id === expected.patronId
    && loan.biblio_id === expected.biblioId;
}

async function synchronize(
  db: PrismaClient,
  localId: string,
  upstream: KohaDigitalLoan,
  priorVersion: number,
) {
  if (upstream.status !== "ACTIVE" || upstream.row_version < priorVersion) {
    fail("LOAN_NOT_RENEWABLE", 409, "This loan cannot be renewed right now.");
  }
  await db.$transaction(async tx => {
    const current = await tx.ebookIssue.findUnique({ where: { id: localId } });
    if (!current || current.authority !== IssueAuthority.KOHA_PLUGIN || (current.rowVersion ?? 0) > upstream.row_version) {
      fail("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.");
    }
    await tx.ebookIssue.update({
      where: { id: localId },
      data: {
        status: IssueStatus.ACTIVE,
        expiresAt: digitalCirculationTimestampDate(upstream.due_at),
        renewalCount: upstream.renewal_count,
        rowVersion: upstream.row_version,
      },
    });
  });
}

async function normalized(db: PrismaClient, id: string, now: Date, maximumRenewals?: number) {
  const refreshed = await db.ebookIssue.findUnique({ where: { id }, include: { ebook: true, readingProgress: true } });
  if (!refreshed) fail("ISSUE_NOT_FOUND", 404, "Loan not found.");
  const loan = refreshed as unknown as LoanRecord;
  return {
    loan,
    normalized: normalizedLoan(loan, effectiveLoanStatus(loan, now, true), now, {
      pluginRenewalsEnabled: true,
      pluginRenewalCapabilityEnabled: true,
      maximumRenewals,
    }),
  };
}

/** Browser identities are ignored; session + exact KOHA_PLUGIN shadow + authoritative mapping are trusted. */
export async function renewAuthoritativePatronLoan(input: {
  patron: SafePatronUser;
  localLoanId: string;
  dependencies: Dependencies;
}): Promise<{ loan: LoanRecord; normalized: BrowserLoan; idempotentReplay: boolean }> {
  const { patron, localLoanId, dependencies } = input;
  if (!dependencies.pluginRenewalsEnabled) fail("RENEWALS_DISABLED", 409, "Digital loan renewal is not enabled.");
  const patronId = Number(patron?.kohaPatronId);
  if (patron?.role !== "PATRON" || !Number.isSafeInteger(patronId) || patronId <= 0) fail("LOAN_ACCESS_DENIED", 403, "You do not have access to this loan.");
  const db = dependencies.db ?? prisma;
  const createId = dependencies.randomUUID ?? randomUUID;
  const now = dependencies.now ?? new Date();
  const local = await db.ebookIssue.findUnique({ where: { id: localLoanId }, include: { ebook: true } });
  if (!local || local.authority !== IssueAuthority.KOHA_PLUGIN || local.kohaPatronId !== patronId
    || local.pluginLoanId == null || local.pluginRequestId == null || local.rowVersion == null) {
    fail("ISSUE_NOT_FOUND", 404, "Loan not found.");
  }
  const request = await db.ebookAccessRequest.findFirst({ where: { issueId: local.id, kohaPatronId: patronId, ebookId: local.ebookId } });
  if (!request) fail("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.");
  const identity = {
    pluginLoanId: local.pluginLoanId,
    pluginRequestId: local.pluginRequestId,
    portalRequestId: request.id,
    patronId,
    biblioId: local.ebook.kohaBiblioId,
  };
  const before = (await listAll(dependencies.client, patronId, createId)).filter(loan => loan.loan_id === identity.pluginLoanId);
  if (before.length !== 1 || !matches(before[0]!, identity)) fail("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.");
  const authoritative = before[0]!;
  if (authoritative.status !== "ACTIVE" || Date.parse(authoritative.due_at) <= now.getTime()) fail("LOAN_NOT_RENEWABLE", 409, "This loan cannot be renewed right now.");

  const correlationId = createId();
  const result = await dependencies.client.renewLoan({
    loanId: identity.pluginLoanId,
    patronId,
    portalRequestId: identity.portalRequestId,
    expectedRowVersion: authoritative.row_version,
    correlationId,
  });
  if (result.ok === true) {
    if (!matches(result.response.loan, identity)) fail("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.");
    await synchronize(db, local.id, result.response.loan, local.rowVersion);
    return { ...(await normalized(db, local.id, now, dependencies.maximumRenewals)), idempotentReplay: result.response.idempotent_replay };
  }
  if (result.code === "NETWORK_ERROR" || result.retryable) {
    const after = (await listAll(dependencies.client, patronId, createId)).filter(loan => loan.loan_id === identity.pluginLoanId);
    if (after.length !== 1 || !matches(after[0]!, identity)) fail("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.");
    const fresh = after[0]!;
    if (fresh.status === "ACTIVE"
      && fresh.row_version === authoritative.row_version + 1
      && fresh.renewal_count === authoritative.renewal_count + 1
      && Date.parse(fresh.due_at) > Date.parse(authoritative.due_at)) {
      await synchronize(db, local.id, fresh, local.rowVersion);
      return { ...(await normalized(db, local.id, now, dependencies.maximumRenewals)), idempotentReplay: true };
    }
    if (fresh.row_version === authoritative.row_version && fresh.due_at === authoritative.due_at) {
      fail("DIGITAL_CIRCULATION_UNAVAILABLE", 503, "The renewal result is unknown. Please try again.");
    }
  }
  if (result.code === "VERSION_CONFLICT") fail("VERSION_CONFLICT", 409, "The loan changed. Refresh and try again.");
  if (["RENEWALS_DISABLED", "LOAN_NOT_RENEWABLE", "MAXIMUM_RENEWALS_REACHED", "LOAN_PAST_DUE"].includes(result.code)) {
    fail(result.code, 409, "This loan cannot be renewed right now.");
  }
  fail("DIGITAL_CIRCULATION_UNAVAILABLE", result.httpStatus === 503 ? 503 : 502, "Digital circulation is temporarily unavailable.");
}
