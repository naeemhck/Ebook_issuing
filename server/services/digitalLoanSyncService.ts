import { randomUUID } from "node:crypto";
import {
  IssueAuthority,
  IssueStatus,
  Prisma,
  type Ebook,
  type EbookAccessRequest,
  type EbookIssue,
} from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import {
  DigitalCirculationTimestampError,
  digitalCirculationTimestampDate,
} from "../koha/digitalCirculationTimestamps.js";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import { authoritativeLoanDisplayEligible } from "./authoritativeReaderEntitlement.js";
import {
  effectiveLoanStatus,
  normalizedLoan,
  type BrowserLoan,
  type LoanRecord,
  type MappingValidator,
} from "./loanLifecycleService.js";

/** Maximum pages retrieved per synchronization (per_page=100 → up to 5,000 loans). */
export const AUTHORITATIVE_LOAN_PAGE_CAP = 50;
export const AUTHORITATIVE_LOAN_PER_PAGE = 100;

export class LoanSyncError extends Error {
  constructor(
    public code: "LOAN_SYNC_UNAVAILABLE" | "LOAN_MAPPING_INVALID" | "DIGITAL_CIRCULATION_UNAVAILABLE" | "INTERNAL_ERROR",
    public status: number,
    message: string,
    public diagnostic?: string,
  ) {
    super(message);
    this.name = "LoanSyncError";
  }
}

type RequestWithEbook = EbookAccessRequest & { ebook: Ebook };

type PreparedShadow = {
  upstream: KohaDigitalLoan;
  request: RequestWithEbook;
  existing: EbookIssue | null;
};

type SyncDependencies = {
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans">
    & Partial<Pick<KohaDigitalCirculationClient, "getLifecycleCapabilities">>;
  randomUUID?: () => string;
  now?: Date;
  db?: typeof prisma;
  /** When true, can_read may become true for ACTIVE authoritative loans after mapping validation. */
  pluginReaderEnabled?: boolean;
  /** When true, can_return may become true for ACTIVE authoritative loans. */
  pluginReturnsEnabled?: boolean;
  pluginRenewalsEnabled?: boolean;
  validateMapping?: MappingValidator;
};

function patronNumber(value: string) {
  const patronId = Number(value);
  if (!Number.isSafeInteger(patronId) || patronId <= 0) {
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_patron_mismatch");
  }
  return patronId;
}

function parseTimestamp(value: string) {
  try {
    return digitalCirculationTimestampDate(value);
  } catch (error) {
    if (!(error instanceof DigitalCirculationTimestampError)) throw error;
    throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_response_invalid");
  }
}

type TxClient = Prisma.TransactionClient;

/**
 * Atomically link EbookAccessRequest.issueId to the KOHA_PLUGIN shadow.
 * Null → set (repair). Same id → idempotent. Different id → fail closed.
 */
async function linkRequestToShadow(
  tx: TxClient,
  request: RequestWithEbook,
  shadowId: string,
  upstream: KohaDigitalLoan,
) {
  if (request.id !== upstream.portal_request_id) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_request_shadow_missing" });
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_shadow_missing");
  }
  if (request.kohaPatronId !== upstream.patron_id) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_request_patron_mismatch" });
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_patron_mismatch");
  }
  if (!request.ebook || request.ebook.kohaBiblioId !== upstream.biblio_id) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_biblio_mismatch" });
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_biblio_mismatch");
  }

  const linked = await tx.ebookAccessRequest.updateMany({
    where: { id: request.id, issueId: null },
    data: { issueId: shadowId },
  });
  if (linked.count === 1) {
    console.info("KOHA_LOAN_SYNC_DIAGNOSTIC", {
      category: "request_shadow_linked",
      requestId: request.id,
      loanId: shadowId,
    });
    return;
  }

  const current = await tx.ebookAccessRequest.findUnique({ where: { id: request.id } });
  if (!current) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_request_shadow_missing" });
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_shadow_missing");
  }
  if (current.issueId === shadowId) {
    return;
  }
  console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "request_issue_conflict" });
  throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "request_issue_conflict");
}

function mapStatus(status: KohaDigitalLoan["status"]): IssueStatus {
  return status as IssueStatus;
}

function toBrowserLoan(
  issue: LoanRecord,
  now: Date,
  pluginReaderCanRead = false,
  pluginReturnsEnabled = false,
  renewal?: { enabled: boolean; maximumRenewals: number },
): BrowserLoan {
  return normalizedLoan(issue, effectiveLoanStatus(issue, now, true), now, {
    pluginReaderCanRead,
    pluginReturnsEnabled,
    pluginRenewalsEnabled: renewal?.enabled === true,
    pluginRenewalCapabilityEnabled: renewal?.enabled === true,
    maximumRenewals: renewal?.maximumRenewals,
  });
}

/** Identity + lifecycle counters (excludes timestamps). Used for equal-rowVersion conflict detection. */
function authoritativeIdentityEquals(existing: EbookIssue, upstream: KohaDigitalLoan, ebookId: string, patronId: number) {
  return existing.authority === IssueAuthority.KOHA_PLUGIN
    && existing.pluginLoanId === upstream.loan_id
    && existing.pluginRequestId === upstream.request_id
    && existing.kohaPatronId === patronId
    && existing.ebookId === ebookId
    && existing.status === mapStatus(upstream.status)
    && existing.renewalCount === upstream.renewal_count
    && existing.rowVersion === upstream.row_version;
}

function authoritativeEquals(existing: EbookIssue, upstream: KohaDigitalLoan, ebookId: string, patronId: number) {
  return authoritativeIdentityEquals(existing, upstream, ebookId, patronId)
    && existing.issuedAt.getTime() === parseTimestamp(upstream.started_at).getTime()
    && existing.expiresAt.getTime() === parseTimestamp(upstream.due_at).getTime()
    && (existing.returnedAt?.getTime() ?? null) === (upstream.returned_at ? parseTimestamp(upstream.returned_at).getTime() : null)
    && (existing.revokedAt?.getTime() ?? null) === (upstream.revoked_at ? parseTimestamp(upstream.revoked_at).getTime() : null)
    && (existing.expiredAt?.getTime() ?? null) === (upstream.expired_at ? parseTimestamp(upstream.expired_at).getTime() : null);
}

async function fetchAllAuthoritativeLoans(
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans">,
  patronId: number,
  createId: () => string,
): Promise<KohaDigitalLoan[]> {
  const firstCorrelation = createId();
  const first = await client.listPatronDigitalLoans({
    patronId,
    page: 1,
    perPage: AUTHORITATIVE_LOAN_PER_PAGE,
    correlationId: firstCorrelation,
  });
  if (first.ok === false) {
    throw mapUpstreamFailure(first.code, first.retryable);
  }

  const expectedTotal = first.response.pagination.total;
  const expectedTotalPages = first.response.pagination.total_pages;
  if (expectedTotalPages > AUTHORITATIVE_LOAN_PAGE_CAP) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_pagination_invalid", patronId, expectedTotalPages });
    throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_pagination_invalid");
  }

  const loans = [...first.response.loans];
  const seen = new Set(loans.map(loan => loan.loan_id));
  if (seen.size !== loans.length) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_duplicate", patronId });
    throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_duplicate");
  }

  for (let page = 2; page <= expectedTotalPages; page += 1) {
    const pageResult = await client.listPatronDigitalLoans({
      patronId,
      page,
      perPage: AUTHORITATIVE_LOAN_PER_PAGE,
      correlationId: createId(),
    });
    if (pageResult.ok === false) throw mapUpstreamFailure(pageResult.code, pageResult.retryable);
    const pagination = pageResult.response.pagination;
    if (
      pagination.page !== page
      || pagination.per_page !== AUTHORITATIVE_LOAN_PER_PAGE
      || pagination.total !== expectedTotal
      || pagination.total_pages !== expectedTotalPages
    ) {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_pagination_invalid", patronId, page });
      throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_pagination_invalid");
    }
    for (const loan of pageResult.response.loans) {
      if (seen.has(loan.loan_id)) {
        console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_duplicate", patronId, loanId: loan.loan_id });
        throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_duplicate");
      }
      seen.add(loan.loan_id);
      loans.push(loan);
    }
  }

  if (loans.length !== expectedTotal && !(expectedTotalPages === 0 && expectedTotal === 0 && loans.length === 0)) {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_pagination_invalid", patronId, collected: loans.length, expectedTotal });
    throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_pagination_invalid");
  }

  return loans;
}

function mapUpstreamFailure(code: string, retryable: boolean): LoanSyncError {
  if (code === "SERVICE_ACCOUNT_NOT_AUTHORIZED" || code === "AUTHENTICATION_REQUIRED") {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_read_unauthorized", code });
    return new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 503, "Authoritative loan data could not be synchronized.", "koha_loan_read_unauthorized");
  }
  if (code === "DIGITAL_CIRCULATION_UNAVAILABLE") {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_read_unavailable", code });
    return new LoanSyncError("DIGITAL_CIRCULATION_UNAVAILABLE", 503, "Digital circulation is temporarily unavailable.", "koha_loan_read_unavailable");
  }
  if (code === "INVALID_INPUT") {
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_response_invalid", code });
    return new LoanSyncError("INTERNAL_ERROR", 500, "The request could not be completed.", "koha_loan_response_invalid");
  }
  console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", {
    category: retryable ? "koha_loan_read_unavailable" : "koha_loan_response_invalid",
    code,
  });
  return new LoanSyncError(
    retryable ? "LOAN_SYNC_UNAVAILABLE" : "LOAN_SYNC_UNAVAILABLE",
    retryable ? 503 : 502,
    "Authoritative loan data could not be synchronized.",
    retryable ? "koha_loan_read_unavailable" : "koha_loan_response_invalid",
  );
}

async function resolveMappings(
  db: typeof prisma,
  patron: SafePatronUser,
  loans: KohaDigitalLoan[],
): Promise<PreparedShadow[]> {
  const patronId = patronNumber(patron.kohaPatronId);
  const prepared: PreparedShadow[] = [];
  for (const upstream of loans) {
    if (upstream.patron_id !== patronId) {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_request_patron_mismatch" });
      throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_patron_mismatch");
    }
    const request = await db.ebookAccessRequest.findUnique({
      where: { id: upstream.portal_request_id },
      include: { ebook: true },
    });
    const recovered = request ?? await recoverAuthoritativeRequestShadow(db, patron, upstream);
    if (!recovered) throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_shadow_missing");
    if (recovered.kohaPatronId !== patronId || recovered.kohaPatronId !== upstream.patron_id) {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_request_patron_mismatch" });
      throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_patron_mismatch");
    }
    if (!recovered.ebook || recovered.ebook.kohaBiblioId !== upstream.biblio_id) {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "loan_biblio_mismatch" });
      throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_biblio_mismatch");
    }
    const existing = await db.ebookIssue.findUnique({ where: { pluginLoanId: upstream.loan_id } });
    if (existing) {
      if (existing.authority !== IssueAuthority.KOHA_PLUGIN) {
        console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "local_shadow_conflict" });
        throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "local_shadow_conflict");
      }
      if (
        existing.kohaPatronId !== patronId
        || existing.ebookId !== recovered.ebookId
        || (existing.pluginRequestId !== null && existing.pluginRequestId !== upstream.request_id)
      ) {
        console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "local_shadow_conflict" });
        throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "local_shadow_conflict");
      }
      if ((existing.rowVersion ?? 0) > upstream.row_version) {
        console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "koha_loan_row_version_regression" });
        throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 502, "Authoritative loan data could not be synchronized.", "koha_loan_row_version_regression");
      }
      // Equal rowVersion with divergent identity/status/renewal is a hard conflict.
      // Timestamp-only drift (e.g. pre-normalization host-local parse) may refresh in-txn.
      if (
        existing.rowVersion === upstream.row_version
        && !authoritativeIdentityEquals(existing, upstream, recovered.ebookId, patronId)
      ) {
        console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "local_shadow_conflict" });
        throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "local_shadow_conflict");
      }
    }
    prepared.push({ upstream, request: recovered, existing });
  }
  return prepared;
}

async function recoverAuthoritativeRequestShadow(
  db: typeof prisma,
  patron: SafePatronUser,
  upstream: KohaDigitalLoan,
): Promise<RequestWithEbook | null> {
  const patronId = patronNumber(patron.kohaPatronId);
  if (upstream.patron_id !== patronId) return null;
  const ebook = await db.ebook.findUnique({ where: { kohaBiblioId: upstream.biblio_id } });
  if (!ebook) return null;
  try {
    const created = await db.ebookAccessRequest.create({
      data: {
        id: upstream.portal_request_id,
        ebookId: ebook.id,
        kohaPatronId: patronId,
        patronCardnumberSnapshot: patron.cardnumber,
        patronNameSnapshot: `${patron.firstname} ${patron.surname}`.trim() || null,
        patronCategoryCodeSnapshot: patron.categoryCode || null,
        departmentSnapshot: patron.department || null,
        branchCodeSnapshot: patron.branchCode || null,
        status: "APPROVED",
        requestedAt: parseTimestamp(upstream.created_at),
        approvedAt: parseTimestamp(upstream.started_at),
      },
      include: { ebook: true },
    });
    console.info("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "authoritative_request_shadow_recovered", loanId: upstream.loan_id });
    return created;
  } catch (error: any) {
    if (error?.code !== "P2002") throw error;
    return await db.ebookAccessRequest.findUnique({
      where: { id: upstream.portal_request_id },
      include: { ebook: true },
    });
  }
}

function shadowWriteData(upstream: KohaDigitalLoan, request: RequestWithEbook, patronId: number): Prisma.EbookIssueUncheckedCreateInput {
  return {
    ebookId: request.ebookId,
    kohaPatronId: patronId,
    patronNameSnapshot: request.patronNameSnapshot,
    patronCategoryCodeSnapshot: request.patronCategoryCodeSnapshot,
    departmentSnapshot: request.departmentSnapshot,
    branchCodeSnapshot: request.branchCodeSnapshot,
    issuedAt: parseTimestamp(upstream.started_at),
    expiresAt: parseTimestamp(upstream.due_at),
    returnedAt: upstream.returned_at ? parseTimestamp(upstream.returned_at) : null,
    revokedAt: upstream.revoked_at ? parseTimestamp(upstream.revoked_at) : null,
    expiredAt: upstream.expired_at ? parseTimestamp(upstream.expired_at) : null,
    renewalCount: upstream.renewal_count,
    status: mapStatus(upstream.status),
    authority: IssueAuthority.KOHA_PLUGIN,
    pluginLoanId: upstream.loan_id,
    pluginRequestId: upstream.request_id,
    rowVersion: upstream.row_version,
  };
}

export async function syncAuthoritativeLoansForPatron(
  patron: SafePatronUser,
  dependencies: SyncDependencies,
): Promise<BrowserLoan[]> {
  if (!patron || patron.role !== "PATRON") {
    throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "loan_request_patron_mismatch");
  }
  const patronId = patronNumber(patron.kohaPatronId);
  const createId = dependencies.randomUUID ?? randomUUID;
  const now = dependencies.now ?? new Date();
  const db = dependencies.db ?? prisma;
  let renewalCapability: { enabled: boolean; maximumRenewals: number } | undefined;
  if (dependencies.pluginRenewalsEnabled && dependencies.client.getLifecycleCapabilities) {
    try {
      const capability = await dependencies.client.getLifecycleCapabilities();
      renewalCapability = {
        enabled: capability.renewalsEnabled,
        maximumRenewals: capability.maximumRenewals,
      };
    } catch {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "lifecycle_capability_unavailable" });
    }
  }

  const upstreamLoans = await fetchAllAuthoritativeLoans(dependencies.client, patronId, createId);
  const prepared = await resolveMappings(db, patron, upstreamLoans);

  const upstreamIds = new Set(upstreamLoans.map(loan => loan.loan_id));
  const stale = await db.ebookIssue.findMany({
    where: {
      kohaPatronId: patronId,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: upstreamIds.size === 0
        ? { not: null }
        : { not: null, notIn: [...upstreamIds] },
    },
    select: { id: true, pluginLoanId: true },
  });
  for (const row of stale) {
    console.info("KOHA_LOAN_SYNC_DIAGNOSTIC", {
      category: "plugin_shadow_absent_upstream",
      loanId: row.id,
    });
  }

  try {
    await db.$transaction(async tx => {
      for (const item of prepared) {
        const data = shadowWriteData(item.upstream, item.request, patronId);
        let shadowId: string;
        if (!item.existing) {
          const created = await tx.ebookIssue.create({ data });
          shadowId = created.id;
        } else {
          shadowId = item.existing.id;
          if (
            !(
              item.existing.rowVersion === item.upstream.row_version
              && authoritativeEquals(item.existing, item.upstream, item.request.ebookId, patronId)
            )
          ) {
            await tx.ebookIssue.update({
              where: { id: item.existing.id },
              data: {
                issuedAt: data.issuedAt,
                expiresAt: data.expiresAt,
                returnedAt: data.returnedAt,
                revokedAt: data.revokedAt,
                expiredAt: data.expiredAt,
                renewalCount: data.renewalCount,
                status: data.status,
                pluginRequestId: data.pluginRequestId,
                rowVersion: data.rowVersion,
              },
            });
          }
        }
        await linkRequestToShadow(tx, item.request, shadowId, item.upstream);
        if (item.upstream.status === "RETURNED"
          || item.upstream.status === "REVOKED"
          || item.upstream.status === "EXPIRED") {
          const readerSessions = (tx as typeof tx & {
            readerSession?: { updateMany: typeof tx.readerSession.updateMany };
          }).readerSession;
          if (readerSessions) {
            await readerSessions.updateMany({
              where: { issueId: shadowId, revokedAt: null },
              data: { revokedAt: now },
            });
          }
        }
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error: any) {
    if (error instanceof LoanSyncError) throw error;
    if (error?.code === "P2002") {
      console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "request_issue_conflict" });
      throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "request_issue_conflict");
    }
    console.warn("KOHA_LOAN_SYNC_DIAGNOSTIC", { category: "local_shadow_write_failed" });
    throw new LoanSyncError("LOAN_SYNC_UNAVAILABLE", 503, "Authoritative loan data could not be synchronized.", "local_shadow_write_failed");
  }

  const shadows = await db.ebookIssue.findMany({
    where: {
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: { in: [...upstreamIds] },
      kohaPatronId: patronId,
    },
    include: { ebook: true, readingProgress: true },
  });
  const byPluginId = new Map(shadows.map(row => [row.pluginLoanId!, row]));
  return Promise.all(upstreamLoans.map(async loan => {
    const shadow = byPluginId.get(loan.loan_id);
    if (!shadow || shadow.ebook.status === undefined) {
      throw new LoanSyncError("INTERNAL_ERROR", 500, "The request could not be completed.", "local_shadow_write_failed");
    }
    let pluginReaderCanRead = false;
    if (dependencies.pluginReaderEnabled && authoritativeLoanDisplayEligible(loan, now)) {
      const mappingOk = dependencies.validateMapping
        ? await dependencies.validateMapping(shadow as LoanRecord)
        : false;
      pluginReaderCanRead = mappingOk;
    }
    return toBrowserLoan(
      shadow as LoanRecord,
      now,
      pluginReaderCanRead,
      dependencies.pluginReturnsEnabled === true,
      renewalCapability,
    );
  }));
}

/** Synchronize only exact, monotonic KOHA_PLUGIN terminal shadows returned by maintenance. */
export async function synchronizeCanonicalExpiredLoans(
  loans: KohaDigitalLoan[],
  db: typeof prisma = prisma,
) {
  let synchronized = 0;
  await db.$transaction(async tx => {
    for (const upstream of loans) {
      if (upstream.status !== "EXPIRED" || !upstream.expired_at) {
        throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "koha_loan_response_invalid");
      }
      const shadow = await tx.ebookIssue.findUnique({
        where: { pluginLoanId: upstream.loan_id },
        include: { ebook: true },
      });
      if (!shadow
        || shadow.authority !== IssueAuthority.KOHA_PLUGIN
        || shadow.pluginRequestId !== upstream.request_id
        || shadow.kohaPatronId !== upstream.patron_id
        || shadow.ebook.kohaBiblioId !== upstream.biblio_id
        || (shadow.rowVersion ?? 0) > upstream.row_version) {
        throw new LoanSyncError("LOAN_MAPPING_INVALID", 409, "The loan mapping is invalid.", "local_shadow_conflict");
      }
      await tx.ebookIssue.update({
        where: { id: shadow.id },
        data: {
          status: IssueStatus.EXPIRED,
          expiresAt: parseTimestamp(upstream.due_at),
          expiredAt: parseTimestamp(upstream.expired_at),
          renewalCount: upstream.renewal_count,
          rowVersion: upstream.row_version,
        },
      });
      await tx.readerSession.updateMany({
        where: { issueId: shadow.id, revokedAt: null },
        data: { revokedAt: parseTimestamp(upstream.expired_at) },
      });
      synchronized += 1;
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return synchronized;
}
