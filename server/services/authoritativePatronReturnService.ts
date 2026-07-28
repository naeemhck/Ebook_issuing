import { randomUUID } from "node:crypto";
import { IssueAuthority, IssueStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import {
  DigitalCirculationTimestampError,
  digitalCirculationTimestampDate,
} from "../koha/digitalCirculationTimestamps.js";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import {
  AUTHORITATIVE_LOAN_PAGE_CAP,
  AUTHORITATIVE_LOAN_PER_PAGE,
} from "./digitalLoanSyncService.js";
import {
  invalidateReaderSessionsForLoan,
} from "./authoritativeReaderEntitlement.js";
import {
  LoanAccessError,
  effectiveLoanStatus,
  normalizedLoan,
  type BrowserLoan,
  type LoanRecord,
} from "./loanLifecycleService.js";

export type AuthoritativeReturnDiagnostic =
  | "authoritative_return_not_enabled"
  | "authoritative_return_verified"
  | "authoritative_return_succeeded"
  | "authoritative_return_idempotent"
  | "authoritative_return_identity_conflict"
  | "authoritative_return_request_conflict"
  | "authoritative_return_biblio_conflict"
  | "authoritative_return_missing"
  | "authoritative_return_not_returnable"
  | "authoritative_return_version_conflict"
  | "authoritative_return_upstream_unavailable"
  | "authoritative_return_ambiguous_active"
  | "authoritative_return_shadow_synced"
  | "authoritative_return_session_invalidated";

type ReturnDependencies = {
  client: Pick<KohaDigitalCirculationClient, "listPatronDigitalLoans" | "returnLoan">;
  db?: PrismaClient;
  randomUUID?: () => string;
  now?: Date;
  pluginReturnsEnabled: boolean;
};

function deny(
  diagnostic: AuthoritativeReturnDiagnostic,
  status = 403,
  code = "LOAN_ACCESS_DENIED",
  message = "You do not have access to this loan.",
): never {
  console.warn("KOHA_PATRON_RETURN_DIAGNOSTIC", { category: diagnostic });
  if (diagnostic === "authoritative_return_upstream_unavailable" || diagnostic === "authoritative_return_ambiguous_active") {
    throw new LoanAccessError(
      "DIGITAL_CIRCULATION_UNAVAILABLE",
      503,
      "Digital circulation is temporarily unavailable.",
      "AUTHORITATIVE_ACCESS_NOT_ENABLED",
    );
  }
  if (diagnostic === "authoritative_return_version_conflict" || diagnostic === "authoritative_return_not_returnable") {
    throw new LoanAccessError("LOAN_ACCESS_DENIED", 409, "This loan cannot be returned right now.", "AUTHORITATIVE_ACCESS_NOT_ENABLED");
  }
  throw new LoanAccessError(code, status, message, "AUTHORITATIVE_ACCESS_NOT_ENABLED");
}

function patronNumber(value: string) {
  const patronId = Number(value);
  if (!Number.isSafeInteger(patronId) || patronId <= 0) {
    deny("authoritative_return_identity_conflict");
  }
  return patronId;
}

function parseTimestamp(value: string) {
  try {
    return digitalCirculationTimestampDate(value);
  } catch (error) {
    if (!(error instanceof DigitalCirculationTimestampError)) throw error;
    deny("authoritative_return_upstream_unavailable", 502, "DIGITAL_CIRCULATION_UNAVAILABLE");
  }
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
    if (first.retryable || first.code === "DIGITAL_CIRCULATION_UNAVAILABLE" || first.code === "NETWORK_ERROR") {
      deny("authoritative_return_upstream_unavailable", 503);
    }
    deny("authoritative_return_upstream_unavailable", 502);
  }

  const expectedTotalPages = first.response.pagination.total_pages;
  if (expectedTotalPages > AUTHORITATIVE_LOAN_PAGE_CAP) {
    deny("authoritative_return_upstream_unavailable", 502);
  }

  const loans = [...first.response.loans];
  const seen = new Set(loans.map((loan) => loan.loan_id));
  if (seen.size !== loans.length) deny("authoritative_return_identity_conflict");

  for (let page = 2; page <= expectedTotalPages; page += 1) {
    const next = await client.listPatronDigitalLoans({
      patronId,
      page,
      perPage: AUTHORITATIVE_LOAN_PER_PAGE,
      correlationId: createId(),
    });
    if (next.ok === false) {
      deny("authoritative_return_upstream_unavailable", 503);
    }
    if (next.response.pagination.page !== page || next.response.pagination.total_pages !== expectedTotalPages) {
      deny("authoritative_return_upstream_unavailable", 502);
    }
    for (const loan of next.response.loans) {
      if (seen.has(loan.loan_id)) deny("authoritative_return_identity_conflict");
      seen.add(loan.loan_id);
      loans.push(loan);
    }
  }

  if (loans.length !== first.response.pagination.total) {
    deny("authoritative_return_upstream_unavailable", 502);
  }
  return loans;
}

function identitiesMatch(
  upstream: KohaDigitalLoan,
  expected: {
    pluginLoanId: number;
    pluginRequestId: number;
    portalRequestId: string;
    patronId: number;
    biblioId: number;
  },
) {
  return upstream.loan_id === expected.pluginLoanId
    && upstream.request_id === expected.pluginRequestId
    && upstream.portal_request_id === expected.portalRequestId
    && upstream.patron_id === expected.patronId
    && upstream.biblio_id === expected.biblioId;
}

async function syncReturnedShadow(
  db: PrismaClient,
  localId: string,
  upstream: KohaDigitalLoan,
  localRowVersion: number,
) {
  if (upstream.row_version < localRowVersion) {
    deny("authoritative_return_version_conflict");
  }
  if (upstream.status !== "RETURNED" || !upstream.returned_at) {
    deny("authoritative_return_not_returnable");
  }
  const returnedAt = parseTimestamp(upstream.returned_at);
  await db.$transaction(async (tx) => {
    const current = await tx.ebookIssue.findUnique({ where: { id: localId } });
    if (!current || current.authority !== IssueAuthority.KOHA_PLUGIN) {
      deny("authoritative_return_missing");
    }
    if ((current.rowVersion ?? 0) > upstream.row_version) {
      deny("authoritative_return_version_conflict");
    }
    await tx.ebookIssue.update({
      where: { id: localId },
      data: {
        status: IssueStatus.RETURNED,
        returnedAt,
        rowVersion: upstream.row_version,
        // Keep issuedAt, expiresAt, renewalCount, pluginLoanId, pluginRequestId unchanged.
      },
    });
  });
  console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
    category: "authoritative_return_shadow_synced",
    loanId: localId,
  });
  await invalidateReaderSessionsForLoan(localId, db);
  console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
    category: "authoritative_return_session_invalidated",
    loanId: localId,
  });
}

async function loadNormalized(
  db: PrismaClient,
  localId: string,
  now: Date,
): Promise<{ loan: LoanRecord; normalized: BrowserLoan }> {
  const refreshed = await db.ebookIssue.findUnique({
    where: { id: localId },
    include: { ebook: true, readingProgress: true },
  });
  if (!refreshed) deny("authoritative_return_missing", 404, "ISSUE_NOT_FOUND", "Loan not found.");
  const loan = refreshed as unknown as LoanRecord;
  const status = effectiveLoanStatus(loan, now, true);
  return {
    loan,
    normalized: normalizedLoan(loan, status, now, {
      pluginReaderCanRead: false,
      pluginReturnsEnabled: true,
    }),
  };
}

/**
 * Authoritative KOHA_PLUGIN patron return.
 * Browser-supplied patron/plugin identities are never trusted; only the session + local shadow + upstream match.
 */
export async function returnAuthoritativePatronLoan(input: {
  patron: SafePatronUser;
  localLoanId: string;
  dependencies: ReturnDependencies;
}): Promise<{ loan: LoanRecord; normalized: BrowserLoan; idempotentReplay: boolean }> {
  const { patron, localLoanId, dependencies } = input;
  if (!dependencies.pluginReturnsEnabled) {
    deny("authoritative_return_not_enabled");
  }
  if (!patron || patron.role !== "PATRON") {
    deny("authoritative_return_identity_conflict");
  }

  const patronId = patronNumber(patron.kohaPatronId);
  const db = dependencies.db ?? prisma;
  const createId = dependencies.randomUUID ?? randomUUID;
  const now = dependencies.now ?? new Date();

  const local = await db.ebookIssue.findUnique({
    where: { id: localLoanId },
    include: { ebook: true },
  });
  if (!local || local.authority !== IssueAuthority.KOHA_PLUGIN) {
    deny("authoritative_return_missing", 404, "ISSUE_NOT_FOUND", "Loan not found.");
  }
  if (local.kohaPatronId !== patronId) {
    deny("authoritative_return_identity_conflict");
  }
  if (local.pluginLoanId == null || local.pluginRequestId == null || local.rowVersion == null) {
    deny("authoritative_return_missing");
  }
  if (!Number.isSafeInteger(local.ebook.kohaBiblioId) || local.ebook.kohaBiblioId <= 0) {
    deny("authoritative_return_biblio_conflict");
  }

  const correlation = await db.ebookAccessRequest.findFirst({
    where: { issueId: localLoanId, kohaPatronId: patronId, ebookId: local.ebookId },
  });
  if (!correlation) {
    deny("authoritative_return_request_conflict");
  }

  const identity = {
    pluginLoanId: local.pluginLoanId,
    pluginRequestId: local.pluginRequestId,
    portalRequestId: correlation.id,
    patronId,
    biblioId: local.ebook.kohaBiblioId,
  };

  let upstreamLoans: KohaDigitalLoan[];
  try {
    upstreamLoans = await fetchAllAuthoritativeLoans(dependencies.client, patronId, createId);
  } catch (error) {
    if (error instanceof LoanAccessError) throw error;
    deny("authoritative_return_upstream_unavailable");
  }

  const matches = upstreamLoans.filter((loan) => loan.loan_id === identity.pluginLoanId);
  if (matches.length === 0) deny("authoritative_return_missing");
  if (matches.length > 1) deny("authoritative_return_identity_conflict");
  let upstream = matches[0]!;
  if (!identitiesMatch(upstream, identity)) {
    deny("authoritative_return_identity_conflict");
  }

  console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
    category: "authoritative_return_verified",
    loanId: localLoanId,
    patronId,
  });

  if (upstream.status === "RETURNED") {
    await syncReturnedShadow(db, local.id, upstream, local.rowVersion);
    const result = await loadNormalized(db, local.id, now);
    console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
      category: "authoritative_return_idempotent",
      loanId: localLoanId,
    });
    return { ...result, idempotentReplay: true };
  }

  if (upstream.status !== "ACTIVE") {
    deny("authoritative_return_not_returnable");
  }

  const returnCorrelationId = createId();
  const returnResult = await dependencies.client.returnLoan({
    loanId: identity.pluginLoanId,
    patronId,
    portalRequestId: identity.portalRequestId,
    expectedRowVersion: upstream.row_version,
    correlationId: returnCorrelationId,
  });

  if (returnResult.ok === true) {
    const returned = returnResult.response.loan;
    if (!identitiesMatch(returned, identity) || returned.status !== "RETURNED") {
      deny("authoritative_return_identity_conflict");
    }
    await syncReturnedShadow(db, local.id, returned, local.rowVersion);
    const result = await loadNormalized(db, local.id, now);
    console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
      category: returnResult.response.idempotent_replay
        ? "authoritative_return_idempotent"
        : "authoritative_return_succeeded",
      loanId: localLoanId,
    });
    return { ...result, idempotentReplay: returnResult.response.idempotent_replay };
  }

  // Ambiguous transport: reconcile via fresh list; do not mark RETURNED blindly.
  if (returnResult.code === "NETWORK_ERROR" || returnResult.retryable) {
    let reconciled: KohaDigitalLoan[];
    try {
      reconciled = await fetchAllAuthoritativeLoans(dependencies.client, patronId, createId);
    } catch (error) {
      if (error instanceof LoanAccessError) throw error;
      deny("authoritative_return_upstream_unavailable");
    }
    const again = reconciled.filter((loan) => loan.loan_id === identity.pluginLoanId);
    if (again.length !== 1 || !identitiesMatch(again[0]!, identity)) {
      deny("authoritative_return_identity_conflict");
    }
    upstream = again[0]!;
    if (upstream.status === "RETURNED") {
      await syncReturnedShadow(db, local.id, upstream, local.rowVersion);
      const result = await loadNormalized(db, local.id, now);
      console.info("KOHA_PATRON_RETURN_DIAGNOSTIC", {
        category: "authoritative_return_idempotent",
        loanId: localLoanId,
      });
      return { ...result, idempotentReplay: true };
    }
    if (upstream.status === "ACTIVE") {
      deny("authoritative_return_ambiguous_active");
    }
    deny("authoritative_return_not_returnable");
  }

  if (returnResult.code === "VERSION_CONFLICT") {
    deny("authoritative_return_version_conflict");
  }
  if (returnResult.code === "LOAN_NOT_RETURNABLE" || returnResult.code === "LOAN_CORRELATION_MISMATCH") {
    deny("authoritative_return_not_returnable");
  }
  if (returnResult.code === "LOAN_NOT_FOUND") {
    deny("authoritative_return_missing");
  }
  // Definitive upstream failure — no local RETURNED update.
  deny("authoritative_return_upstream_unavailable", returnResult.httpStatus === 503 ? 503 : 502);
}
