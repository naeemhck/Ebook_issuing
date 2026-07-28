import { AccessEventType, AccessResult, EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import { prisma } from "../db/prisma.js";

export type LoanStatus = "active" | "expired" | "returned" | "revoked" | "invalid";
export type LoanAccessReason =
  | "ACTIVE"
  | "RETURNED"
  | "EXPIRED"
  | "WRONG_PATRON"
  | "INVALID_MAPPING"
  | "MISSING_LOAN"
  | "AUTHORITATIVE_ACCESS_NOT_ENABLED";

/** Safe public denial for plugin-authoritative shadows. Never expose authority internals. */
const PUBLIC_PLUGIN_ACCESS_DENIAL = {
  code: "LOAN_ACCESS_DENIED",
  status: 403,
  message: "You do not have access to this loan.",
  reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED" as const
};

export type LoanRecord = {
  id: string;
  ebookId: string;
  kohaPatronId: number;
  issuedAt: Date;
  expiresAt: Date;
  returnedAt: Date | null;
  revokedAt: Date | null;
  expiredAt?: Date | null;
  renewalCount?: number;
  status: IssueStatus;
  authority: IssueAuthority;
  pluginLoanId?: number | null;
  pluginRequestId?: number | null;
  rowVersion?: number | null;
  readingProgress?: {
    locationType?: string;
    locationValue?: string;
    totalSeconds?: number;
    lastOpenedAt?: Date | null;
  } | null;
  ebook: {
    id: string;
    kohaBiblioId: number;
    titleCache: string | null;
    authorCache: string | null;
    status: EbookStatus;
    downloadAllowed: boolean;
  };
};

export type BrowserLoan = {
  loan_id: string;
  ebook_id: string;
  biblio_id: string;
  title: string;
  author: string;
  cover_url: string | null;
  issued_at: string;
  due_at: string;
  returned_at: string | null;
  status: LoanStatus;
  can_read: boolean;
  /** Server-computed: LOCAL active loans, or KOHA_PLUGIN active when returns flag is enabled. */
  can_return: boolean;
  /** Safe server-computed lifecycle capability; contains no plugin identity. */
  can_renew: boolean;
  renewal_count: number;
  remaining_renewals: number | null;
  remaining_seconds: number;
  reader_issue_id: string;
  reading_progress: {
    locationType: string;
    locationValue: string;
    totalSeconds: number;
  } | null;
};

export type MappingValidator = (loan: LoanRecord) => Promise<boolean>;

export interface LoanRepository {
  findIssue(id: string): Promise<LoanRecord | null>;
  listPatronIssues(patronId: number): Promise<LoanRecord[]>;
  expireIssue(id: string, now: Date): Promise<LoanRecord | null>;
  returnActiveIssue(id: string, now: Date): Promise<LoanRecord | null>;
}

const includeEbook = { ebook: true, readingProgress: true } as const;

export const loanRepository: LoanRepository = {
  findIssue: id => prisma.ebookIssue.findUnique({ where: { id }, include: includeEbook }) as Promise<LoanRecord | null>,
  listPatronIssues: patronId => prisma.ebookIssue.findMany({ where: { kohaPatronId: patronId }, include: includeEbook, orderBy: { issuedAt: "desc" } }) as Promise<LoanRecord[]>,
  expireIssue: (id, now) => prisma.$transaction(async tx => {
    const transitioned = await tx.ebookIssue.updateMany({
      where: { id, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { lte: now } },
      data: { status: IssueStatus.EXPIRED, expiredAt: now }
    });
    await tx.readerSession.updateMany({ where: { issueId: id, revokedAt: null }, data: { revokedAt: now } });
    if (transitioned.count) {
      const issue = await tx.ebookIssue.findUnique({ where: { id }, select: { ebookId: true, kohaPatronId: true } });
      if (issue) await tx.accessEvent.create({ data: { issueId: id, ebookId: issue.ebookId, kohaPatronId: issue.kohaPatronId, eventType: AccessEventType.ISSUE_EXPIRED, result: AccessResult.ALLOWED } });
    }
    return tx.ebookIssue.findUnique({ where: { id }, include: includeEbook }) as Promise<LoanRecord | null>;
  }),
  returnActiveIssue: (id, now) => prisma.$transaction(async tx => {
    const transitioned = await tx.ebookIssue.updateMany({
      where: { id, authority: IssueAuthority.LOCAL, status: IssueStatus.ACTIVE, expiresAt: { gt: now } },
      data: { status: IssueStatus.RETURNED, returnedAt: now }
    });
    await tx.readerSession.updateMany({ where: { issueId: id, revokedAt: null }, data: { revokedAt: now } });
    if (transitioned.count) {
      const issue = await tx.ebookIssue.findUnique({ where: { id }, select: { ebookId: true, kohaPatronId: true } });
      if (issue) await tx.accessEvent.create({ data: { issueId: id, ebookId: issue.ebookId, kohaPatronId: issue.kohaPatronId, eventType: AccessEventType.ISSUE_RETURNED, result: AccessResult.ALLOWED } });
    }
    return tx.ebookIssue.findUnique({ where: { id }, include: includeEbook }) as Promise<LoanRecord | null>;
  })
};

export class LoanAccessError extends Error {
  constructor(public code: string, public status: number, message: string, public reason: LoanAccessReason) {
    super(message);
    this.name = "LoanAccessError";
  }
}

function patronNumber(value: string | number) {
  const patronId = Number(value);
  if (!Number.isSafeInteger(patronId) || patronId <= 0) throw new LoanAccessError("INVALID_PATRON", 400, "The patron identity is invalid.", "WRONG_PATRON");
  return patronId;
}

export function isPluginAuthoritativeLoan(loan: Pick<LoanRecord, "authority">) {
  return loan.authority === IssueAuthority.KOHA_PLUGIN;
}

export function effectiveLoanStatus(loan: LoanRecord, now: Date, mappingValid = true): LoanStatus {
  if (loan.status === IssueStatus.RETURNED || loan.returnedAt) return "returned";
  if (loan.status === IssueStatus.EXPIRED || loan.expiredAt || loan.expiresAt.getTime() <= now.getTime()) return "expired";
  if (loan.status === IssueStatus.RENEWAL_PENDING) return "invalid";
  if (loan.status === IssueStatus.REVOKED || loan.revokedAt) return "revoked";
  if (loan.ebook.status !== EbookStatus.ACTIVE || !mappingValid) return "invalid";
  return "active";
}

async function reconcileExpiry(loan: LoanRecord, now: Date, repository: LoanRepository) {
  // Plugin-authoritative shadows are not locally transitioned by portal expiry reconciliation.
  if (isPluginAuthoritativeLoan(loan)) return loan;
  if (loan.expiresAt.getTime() > now.getTime() || loan.status === IssueStatus.RETURNED) return loan;
  if (loan.status !== IssueStatus.EXPIRED) console.info("LOAN_EXPIRED_RECONCILED", { loanId: loan.id });
  return await repository.expireIssue(loan.id, now) ?? { ...loan, status: IssueStatus.EXPIRED, expiredAt: now };
}

export function normalizedLoan(
  loan: LoanRecord,
  status: LoanStatus,
  now: Date,
  options?: {
    pluginReaderCanRead?: boolean;
    pluginReturnsEnabled?: boolean;
    pluginRenewalsEnabled?: boolean;
    pluginRenewalCapabilityEnabled?: boolean;
    maximumRenewals?: number;
  },
): BrowserLoan {
  const canRead = isPluginAuthoritativeLoan(loan)
    ? status === "active" && options?.pluginReaderCanRead === true
    : status === "active";
  const canReturn = status === "active"
    && (
      isPluginAuthoritativeLoan(loan)
        ? options?.pluginReturnsEnabled === true
        : true
    );
  const renewalCount = loan.renewalCount ?? 0;
  const maximumRenewals = options?.maximumRenewals;
  const canRenew = isPluginAuthoritativeLoan(loan)
    && status === "active"
    && loan.expiresAt.getTime() > now.getTime()
    && options?.pluginRenewalsEnabled === true
    && options?.pluginRenewalCapabilityEnabled === true
    && Number.isSafeInteger(maximumRenewals)
    && maximumRenewals! >= 0
    && renewalCount < maximumRenewals!;
  return {
    loan_id: loan.id,
    ebook_id: loan.ebookId,
    biblio_id: String(loan.ebook.kohaBiblioId),
    title: loan.ebook.titleCache ?? "Unknown eBook",
    author: loan.ebook.authorCache ?? "Unknown Author",
    cover_url: null,
    issued_at: loan.issuedAt.toISOString(),
    due_at: loan.expiresAt.toISOString(),
    returned_at: loan.returnedAt?.toISOString() ?? null,
    status,
    can_read: canRead,
    can_return: canReturn,
    can_renew: canRenew,
    renewal_count: renewalCount,
    remaining_renewals: Number.isSafeInteger(maximumRenewals)
      ? Math.max(0, maximumRenewals! - renewalCount)
      : null,
    remaining_seconds: canRead ? Math.max(0, Math.ceil((loan.expiresAt.getTime() - now.getTime()) / 1000)) : 0,
    reader_issue_id: loan.id,
    reading_progress: loan.readingProgress && typeof loan.readingProgress.locationType === "string" && typeof loan.readingProgress.locationValue === "string" ? {
      locationType: loan.readingProgress.locationType,
      locationValue: loan.readingProgress.locationValue,
      totalSeconds: loan.readingProgress.totalSeconds ?? 0
    } : null
  };
}

export async function listPatronLoans(input: {
  patronId: string | number;
  now?: Date;
  validateMapping: MappingValidator;
  repository?: LoanRepository;
  /** When true, KOHA_PLUGIN can_read may become true only via verifyPluginEntitlement. */
  pluginReaderEnabled?: boolean;
  /** When true, KOHA_PLUGIN can_return may become true for active shadows. */
  pluginReturnsEnabled?: boolean;
  pluginRenewalsEnabled?: boolean;
  pluginRenewalCapabilityEnabled?: boolean;
  maximumRenewals?: number;
  /**
   * Freshness boundary when loans sync is disabled: each plugin shadow may be
   * checked with a dedicated authoritative verification callback.
   * Upstream 503 should throw so My Loans surfaces a retryable error.
   */
  verifyPluginEntitlement?: (loan: LoanRecord) => Promise<boolean>;
}) {
  const repository = input.repository ?? loanRepository;
  const patronId = patronNumber(input.patronId);
  const now = input.now ?? new Date();
  return Promise.all((await repository.listPatronIssues(patronId)).map(async row => {
    const loan = await reconcileExpiry(row, now, repository);
    let mappingValid = true;
    if (effectiveLoanStatus(loan, now) === "active" && !isPluginAuthoritativeLoan(loan)) {
      mappingValid = await input.validateMapping(loan);
      if (!mappingValid) console.warn("LOAN_MAPPING_INVALID", { loanId: loan.id });
    }
    const status = effectiveLoanStatus(loan, now, mappingValid);
    if (isPluginAuthoritativeLoan(loan)) {
      let pluginReaderCanRead = false;
      if (input.pluginReaderEnabled && status === "active" && input.verifyPluginEntitlement) {
        pluginReaderCanRead = await input.verifyPluginEntitlement(loan);
      }
      return normalizedLoan(loan, status, now, {
        pluginReaderCanRead,
        pluginReturnsEnabled: input.pluginReturnsEnabled === true,
        pluginRenewalsEnabled: input.pluginRenewalsEnabled === true,
        pluginRenewalCapabilityEnabled: input.pluginRenewalCapabilityEnabled === true,
        maximumRenewals: input.maximumRenewals,
      });
    }
    return normalizedLoan(loan, status, now);
  }));
}

export async function authorizeLoanAccess(input: {
  loanId: string;
  patronId: string | number;
  ebookId?: string;
  now?: Date;
  validateMapping?: MappingValidator;
  repository?: LoanRepository;
  pluginReaderEnabled?: boolean;
  /** Opaque proof from verifyAuthoritativeReaderEntitlement; never accept browser-forged objects. */
  verifiedEntitlement?: {
    localLoanId: string;
    patronId: number;
    ebookId: string;
    pluginLoanId: number;
    authoritativeRowVersion: number;
  };
  assertVerifiedEntitlement?: (
    value: unknown,
    expected: { localLoanId: string; patronId: number; ebookId?: string },
  ) => void;
}) {
  const repository = input.repository ?? loanRepository;
  const patronId = patronNumber(input.patronId);
  const now = input.now ?? new Date();
  const found = await repository.findIssue(input.loanId);
  if (!found) throw new LoanAccessError("ISSUE_NOT_FOUND", 404, "Loan not found.", "MISSING_LOAN");
  if (found.kohaPatronId !== patronId) {
    console.warn("LOAN_ACCESS_DENIED", { reason: "WRONG_PATRON", loanId: found.id });
    throw new LoanAccessError("ISSUE_NOT_OWNED", 403, "You do not have access to this loan.", "WRONG_PATRON");
  }
  if (isPluginAuthoritativeLoan(found)) {
    if (!input.pluginReaderEnabled) {
      console.warn("LOAN_ACCESS_DENIED", { reason: PUBLIC_PLUGIN_ACCESS_DENIAL.reason, loanId: found.id });
      throw new LoanAccessError(
        PUBLIC_PLUGIN_ACCESS_DENIAL.code,
        PUBLIC_PLUGIN_ACCESS_DENIAL.status,
        PUBLIC_PLUGIN_ACCESS_DENIAL.message,
        PUBLIC_PLUGIN_ACCESS_DENIAL.reason
      );
    }
    if (!input.assertVerifiedEntitlement) {
      console.warn("LOAN_ACCESS_DENIED", { reason: PUBLIC_PLUGIN_ACCESS_DENIAL.reason, loanId: found.id });
      throw new LoanAccessError(
        PUBLIC_PLUGIN_ACCESS_DENIAL.code,
        PUBLIC_PLUGIN_ACCESS_DENIAL.status,
        PUBLIC_PLUGIN_ACCESS_DENIAL.message,
        PUBLIC_PLUGIN_ACCESS_DENIAL.reason
      );
    }
    input.assertVerifiedEntitlement(input.verifiedEntitlement, {
      localLoanId: found.id,
      patronId,
      ebookId: input.ebookId ?? found.ebookId,
    });
    if (input.ebookId && input.ebookId !== found.ebookId) {
      throw new LoanAccessError("ISSUE_EBOOK_MISMATCH", 403, "You do not have access to this eBook.", "INVALID_MAPPING");
    }
    // Plugin access is governed solely by the verified entitlement; local status is not enough.
    return { allowed: true as const, reason: "ACTIVE" as const, loan: found };
  }
  const loan = await reconcileExpiry(found, now, repository);
  if (input.ebookId && input.ebookId !== loan.ebookId) throw new LoanAccessError("ISSUE_EBOOK_MISMATCH", 403, "You do not have access to this eBook.", "INVALID_MAPPING");
  const preliminary = effectiveLoanStatus(loan, now);
  if (preliminary === "returned") {
    console.warn("LOAN_ACCESS_DENIED", { reason: "RETURNED", loanId: loan.id });
    throw new LoanAccessError("ISSUE_RETURNED", 403, "This loan has been returned.", "RETURNED");
  }
  if (preliminary === "expired") {
    console.warn("LOAN_ACCESS_DENIED", { reason: "EXPIRED", loanId: loan.id });
    throw new LoanAccessError("ISSUE_EXPIRED", 403, "This loan has expired.", "EXPIRED");
  }
  if (preliminary === "invalid" || (input.validateMapping && !await input.validateMapping(loan))) {
    console.warn("LOAN_ACCESS_DENIED", { reason: "INVALID_MAPPING", loanId: loan.id });
    throw new LoanAccessError("ISSUE_INVALID", 409, "This loan is not currently readable.", "INVALID_MAPPING");
  }
  return { allowed: true as const, reason: "ACTIVE" as const, loan };
}

export async function returnLoan(input: {
  loanId: string;
  patronId?: string | number;
  allowLibrarian?: boolean;
  now?: Date;
  repository?: LoanRepository;
  /** When false/absent, KOHA_PLUGIN returns remain denied (Phase 4B flag). */
  pluginReturnsEnabled?: boolean;
  /**
   * Authoritative plugin return. Invoked only for KOHA_PLUGIN when returns are enabled.
   * Must use trusted session patron + server-side plugin IDs (never browser-supplied).
   */
  authoritativeReturn?: (args: {
    loanId: string;
    patronId: number;
  }) => Promise<{ loan: LoanRecord; normalized: BrowserLoan }>;
}) {
  const repository = input.repository ?? loanRepository;
  const now = input.now ?? new Date();
  const found = await repository.findIssue(input.loanId);
  if (!found) throw new LoanAccessError("ISSUE_NOT_FOUND", 404, "Loan not found.", "MISSING_LOAN");
  if (!input.allowLibrarian && found.kohaPatronId !== patronNumber(input.patronId!)) throw new LoanAccessError("ISSUE_NOT_OWNED", 403, "You do not have access to this loan.", "WRONG_PATRON");
  if (isPluginAuthoritativeLoan(found)) {
    if (!input.pluginReturnsEnabled || !input.authoritativeReturn) {
      console.warn("LOAN_ACCESS_DENIED", { reason: PUBLIC_PLUGIN_ACCESS_DENIAL.reason, loanId: found.id });
      throw new LoanAccessError(
        PUBLIC_PLUGIN_ACCESS_DENIAL.code,
        PUBLIC_PLUGIN_ACCESS_DENIAL.status,
        PUBLIC_PLUGIN_ACCESS_DENIAL.message,
        PUBLIC_PLUGIN_ACCESS_DENIAL.reason
      );
    }
    const patronId = patronNumber(input.patronId!);
    return input.authoritativeReturn({ loanId: found.id, patronId });
  }
  console.info("LOAN_RETURN_ATTEMPT", { loanId: found.id });
  const reconciled = await reconcileExpiry(found, now, repository);
  const status = effectiveLoanStatus(reconciled, now);
  if (status !== "active") return { loan: reconciled, normalized: normalizedLoan(reconciled, status, now) };
  const returned = await repository.returnActiveIssue(found.id, now);
  if (!returned) throw new LoanAccessError("ISSUE_NOT_FOUND", 404, "Loan not found.", "MISSING_LOAN");
  console.info("LOAN_RETURN_SUCCEEDED", { loanId: found.id });
  return { loan: returned, normalized: normalizedLoan(returned, effectiveLoanStatus(returned, now), now) };
}
