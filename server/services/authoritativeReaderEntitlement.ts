import { randomUUID } from "node:crypto";
import { IssueAuthority, IssueStatus, type EbookIssue, type PrismaClient } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import { digitalCirculationTimestampMs } from "../koha/digitalCirculationTimestamps.js";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import {
  AUTHORITATIVE_LOAN_PAGE_CAP,
  AUTHORITATIVE_LOAN_PER_PAGE,
  LoanSyncError,
} from "./digitalLoanSyncService.js";
import { LoanAccessError, type LoanRecord } from "./loanLifecycleService.js";

/** Runtime-only registry — forged plain objects cannot enter this set. */
const sealedEntitlements = new WeakSet<object>();

export type VerifiedAuthoritativeEntitlement = {
  readonly localLoanId: string;
  readonly patronId: number;
  readonly ebookId: string;
  readonly pluginLoanId: number;
  readonly authoritativeRowVersion: number;
  readonly verifiedAt: number;
  readonly dueAtMs: number;
};

const CLOCK_SKEW_MS = 60_000;

export type AuthoritativeEntitlementDiagnostic =
  | "authoritative_entitlement_verified"
  | "authoritative_entitlement_not_active"
  | "authoritative_entitlement_due"
  | "authoritative_entitlement_missing"
  | "authoritative_entitlement_identity_conflict"
  | "authoritative_entitlement_request_conflict"
  | "authoritative_entitlement_biblio_conflict"
  | "authoritative_entitlement_row_version_regression"
  | "authoritative_entitlement_mapping_invalid"
  | "authoritative_entitlement_upstream_unavailable"
  | "authoritative_entitlement_session_invalidated"
  | "authoritative_access_not_enabled";

type EntitlementDependencies = {
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans">;
  validateMapping: (loan: LoanRecord) => Promise<boolean>;
  db?: PrismaClient;
  randomUUID?: () => string;
  now?: Date;
};

function deny(diagnostic: AuthoritativeEntitlementDiagnostic, status = 403, code = "LOAN_ACCESS_DENIED"): never {
  console.warn("KOHA_READER_ENTITLEMENT_DIAGNOSTIC", { category: diagnostic });
  if (diagnostic === "authoritative_entitlement_upstream_unavailable") {
    throw new LoanAccessError(
      "DIGITAL_CIRCULATION_UNAVAILABLE",
      503,
      "Digital circulation is temporarily unavailable.",
      "AUTHORITATIVE_ACCESS_NOT_ENABLED",
    );
  }
  if (diagnostic === "authoritative_entitlement_mapping_invalid") {
    throw new LoanAccessError("ISSUE_INVALID", 409, "This loan is not currently readable.", "INVALID_MAPPING");
  }
  throw new LoanAccessError(code, status, "You do not have access to this loan.", "AUTHORITATIVE_ACCESS_NOT_ENABLED");
}

function patronNumber(value: string) {
  const patronId = Number(value);
  if (!Number.isSafeInteger(patronId) || patronId <= 0) {
    deny("authoritative_entitlement_identity_conflict");
  }
  return patronId;
}

function parseTimestamp(value: string, diagnostic: AuthoritativeEntitlementDiagnostic = "authoritative_entitlement_not_active") {
  try {
    return digitalCirculationTimestampMs(value);
  } catch {
    deny(diagnostic);
  }
}

function sealEntitlement(input: {
  localLoanId: string;
  patronId: number;
  ebookId: string;
  pluginLoanId: number;
  authoritativeRowVersion: number;
  verifiedAt: number;
  dueAtMs: number;
}): VerifiedAuthoritativeEntitlement {
  const proof = Object.freeze({
    localLoanId: input.localLoanId,
    patronId: input.patronId,
    ebookId: input.ebookId,
    pluginLoanId: input.pluginLoanId,
    authoritativeRowVersion: input.authoritativeRowVersion,
    verifiedAt: input.verifiedAt,
    dueAtMs: input.dueAtMs,
  });
  sealedEntitlements.add(proof);
  return proof;
}

/** Runtime guard — rejects forged plain objects. */
export function assertVerifiedAuthoritativeEntitlement(
  value: unknown,
  expected: { localLoanId: string; patronId: number; ebookId?: string },
): VerifiedAuthoritativeEntitlement {
  if (!value || typeof value !== "object" || !sealedEntitlements.has(value)) {
    deny("authoritative_entitlement_missing");
  }
  const proof = value as VerifiedAuthoritativeEntitlement;
  if (proof.localLoanId !== expected.localLoanId || proof.patronId !== expected.patronId) {
    deny("authoritative_entitlement_identity_conflict");
  }
  if (expected.ebookId && proof.ebookId !== expected.ebookId) {
    deny("authoritative_entitlement_biblio_conflict");
  }
  return proof;
}

async function fetchAllAuthoritativeLoans(
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans">,
  patronId: number,
  createId: () => string,
): Promise<KohaDigitalLoan[]> {
  const first = await client.listPatronDigitalLoans({
    patronId,
    page: 1,
    perPage: AUTHORITATIVE_LOAN_PER_PAGE,
    correlationId: createId(),
  });
  if (first.ok === false) {
    if (first.code === "AUTHENTICATION_REQUIRED" || first.code === "SERVICE_ACCOUNT_NOT_AUTHORIZED") {
      deny("authoritative_entitlement_upstream_unavailable", 503, "DIGITAL_CIRCULATION_UNAVAILABLE");
    }
    if (first.retryable || first.code === "DIGITAL_CIRCULATION_UNAVAILABLE" || first.code === "NETWORK_ERROR") {
      deny("authoritative_entitlement_upstream_unavailable", 503, "DIGITAL_CIRCULATION_UNAVAILABLE");
    }
    deny("authoritative_entitlement_upstream_unavailable", 502, "DIGITAL_CIRCULATION_UNAVAILABLE");
  }

  const expectedTotalPages = first.response.pagination.total_pages;
  if (expectedTotalPages > AUTHORITATIVE_LOAN_PAGE_CAP) {
    deny("authoritative_entitlement_upstream_unavailable");
  }

  const loans = [...first.response.loans];
  const seen = new Set(loans.map((loan) => loan.loan_id));
  if (seen.size !== loans.length) deny("authoritative_entitlement_identity_conflict");

  for (let page = 2; page <= expectedTotalPages; page += 1) {
    const next = await client.listPatronDigitalLoans({
      patronId,
      page,
      perPage: AUTHORITATIVE_LOAN_PER_PAGE,
      correlationId: createId(),
    });
    if (next.ok === false) {
      deny("authoritative_entitlement_upstream_unavailable", 503, "DIGITAL_CIRCULATION_UNAVAILABLE");
    }
    if (next.response.pagination.page !== page || next.response.pagination.total_pages !== expectedTotalPages) {
      deny("authoritative_entitlement_upstream_unavailable");
    }
    for (const loan of next.response.loans) {
      if (seen.has(loan.loan_id)) deny("authoritative_entitlement_identity_conflict");
      seen.add(loan.loan_id);
      loans.push(loan);
    }
  }

  if (loans.length !== first.response.pagination.total) {
    deny("authoritative_entitlement_upstream_unavailable");
  }
  return loans;
}

function assertLifecycleActive(upstream: KohaDigitalLoan, nowMs: number) {
  if (upstream.status !== "ACTIVE") deny("authoritative_entitlement_not_active");
  const startedAt = parseTimestamp(upstream.started_at);
  const dueAt = parseTimestamp(upstream.due_at);
  if (startedAt > nowMs + CLOCK_SKEW_MS) deny("authoritative_entitlement_not_active");
  if (dueAt <= nowMs) deny("authoritative_entitlement_due");
  if (upstream.returned_at != null) deny("authoritative_entitlement_not_active");
  if (upstream.revoked_at != null) deny("authoritative_entitlement_not_active");
  if (upstream.expired_at != null) deny("authoritative_entitlement_not_active");
  return dueAt;
}

function fieldsConsistent(local: EbookIssue, upstream: KohaDigitalLoan, ebookId: string, patronId: number) {
  return local.authority === IssueAuthority.KOHA_PLUGIN
    && local.pluginLoanId === upstream.loan_id
    && local.pluginRequestId === upstream.request_id
    && local.kohaPatronId === patronId
    && local.ebookId === ebookId
    && local.status === (upstream.status as IssueStatus)
    && local.issuedAt.getTime() === parseTimestamp(upstream.started_at)
    && local.expiresAt.getTime() === parseTimestamp(upstream.due_at)
    && (local.returnedAt?.getTime() ?? null) === (upstream.returned_at ? parseTimestamp(upstream.returned_at) : null)
    && (local.revokedAt?.getTime() ?? null) === (upstream.revoked_at ? parseTimestamp(upstream.revoked_at) : null)
    && (local.expiredAt?.getTime() ?? null) === (upstream.expired_at ? parseTimestamp(upstream.expired_at) : null)
    && local.renewalCount === upstream.renewal_count
    && local.rowVersion === upstream.row_version;
}

async function applyUpstreamShadowUpdate(
  db: PrismaClient,
  localId: string,
  upstream: KohaDigitalLoan,
) {
  await db.ebookIssue.update({
    where: { id: localId },
    data: {
      issuedAt: new Date(parseTimestamp(upstream.started_at)),
      expiresAt: new Date(parseTimestamp(upstream.due_at)),
      returnedAt: upstream.returned_at ? new Date(parseTimestamp(upstream.returned_at)) : null,
      revokedAt: upstream.revoked_at ? new Date(parseTimestamp(upstream.revoked_at)) : null,
      expiredAt: upstream.expired_at ? new Date(parseTimestamp(upstream.expired_at)) : null,
      renewalCount: upstream.renewal_count,
      status: upstream.status as IssueStatus,
      pluginRequestId: upstream.request_id,
      rowVersion: upstream.row_version,
    },
  });
}

/**
 * Fresh server-side authoritative verification for KOHA_PLUGIN reader access.
 * Local shadows never independently grant entitlement.
 */
export async function verifyAuthoritativeReaderEntitlement(input: {
  patron: SafePatronUser;
  localLoanId: string;
  ebookId?: string;
  dependencies: EntitlementDependencies;
}): Promise<VerifiedAuthoritativeEntitlement> {
  const { patron, localLoanId, ebookId, dependencies } = input;
  if (!patron || patron.role !== "PATRON") deny("authoritative_entitlement_identity_conflict");
  const patronId = patronNumber(patron.kohaPatronId);
  const db = dependencies.db ?? prisma;
  const createId = dependencies.randomUUID ?? randomUUID;
  const now = dependencies.now ?? new Date();
  const nowMs = now.getTime();

  const local = await db.ebookIssue.findUnique({
    where: { id: localLoanId },
    include: { ebook: true },
  });
  if (!local || local.authority !== IssueAuthority.KOHA_PLUGIN) {
    deny("authoritative_entitlement_missing");
  }
  if (local.kohaPatronId !== patronId) deny("authoritative_entitlement_identity_conflict");
  if (ebookId && ebookId !== local.ebookId) deny("authoritative_entitlement_biblio_conflict");
  if (local.pluginLoanId == null || local.pluginRequestId == null || local.rowVersion == null) {
    deny("authoritative_entitlement_missing");
  }
  if (!Number.isSafeInteger(local.ebook.kohaBiblioId) || local.ebook.kohaBiblioId <= 0) {
    deny("authoritative_entitlement_biblio_conflict");
  }

  // Prefer the request linked to this shadow; never infer solely from patron+biblio.
  const correlation = await db.ebookAccessRequest.findFirst({
    where: { issueId: localLoanId, kohaPatronId: patronId, ebookId: local.ebookId },
  });
  if (!correlation) deny("authoritative_entitlement_request_conflict");

  let upstreamLoans: KohaDigitalLoan[];
  try {
    upstreamLoans = await fetchAllAuthoritativeLoans(dependencies.client, patronId, createId);
  } catch (error) {
    if (error instanceof LoanAccessError) throw error;
    if (error instanceof LoanSyncError) {
      deny("authoritative_entitlement_upstream_unavailable", error.status, error.code);
    }
    deny("authoritative_entitlement_upstream_unavailable");
  }

  const matches = upstreamLoans.filter((loan) => loan.loan_id === local.pluginLoanId);
  if (matches.length === 0) deny("authoritative_entitlement_missing");
  if (matches.length > 1) deny("authoritative_entitlement_identity_conflict");
  const upstream = matches[0]!;

  if (upstream.request_id !== local.pluginRequestId) deny("authoritative_entitlement_request_conflict");
  if (upstream.patron_id !== patronId) deny("authoritative_entitlement_identity_conflict");
  if (upstream.biblio_id !== local.ebook.kohaBiblioId) deny("authoritative_entitlement_biblio_conflict");
  if (upstream.portal_request_id !== correlation.id) deny("authoritative_entitlement_request_conflict");

  if (upstream.row_version < local.rowVersion) {
    deny("authoritative_entitlement_row_version_regression");
  }
  if (upstream.row_version > local.rowVersion) {
    await applyUpstreamShadowUpdate(db, local.id, upstream);
  } else if (!fieldsConsistent(local, upstream, local.ebookId, patronId)) {
    deny("authoritative_entitlement_identity_conflict");
  }

  const dueAtMs = assertLifecycleActive(upstream, nowMs);

  const refreshed = await db.ebookIssue.findUnique({
    where: { id: local.id },
    include: { ebook: true, readingProgress: true },
  });
  if (!refreshed) deny("authoritative_entitlement_missing");
  const loanRecord = refreshed as unknown as LoanRecord;
  const mappingValid = await dependencies.validateMapping(loanRecord);
  if (!mappingValid) deny("authoritative_entitlement_mapping_invalid");

  const proof = sealEntitlement({
    localLoanId: local.id,
    patronId,
    ebookId: local.ebookId,
    pluginLoanId: local.pluginLoanId,
    authoritativeRowVersion: upstream.row_version,
    verifiedAt: nowMs,
    dueAtMs,
  });
  console.info("KOHA_READER_ENTITLEMENT_DIAGNOSTIC", {
    category: "authoritative_entitlement_verified",
    loanId: local.id,
    patronId,
  });
  return proof;
}

/** My Loans display eligibility from an already-fetched authoritative loan (same sync freshness). */
export function authoritativeLoanDisplayEligible(upstream: KohaDigitalLoan, now: Date = new Date()) {
  try {
    assertLifecycleActive(upstream, now.getTime());
    return true;
  } catch {
    return false;
  }
}

export async function invalidateReaderSessionsForLoan(loanId: string, db: PrismaClient = prisma) {
  const now = new Date();
  await db.readerSession.updateMany({
    where: { issueId: loanId, revokedAt: null },
    data: { revokedAt: now },
  });
  console.info("KOHA_READER_ENTITLEMENT_DIAGNOSTIC", {
    category: "authoritative_entitlement_session_invalidated",
    loanId,
  });
}
