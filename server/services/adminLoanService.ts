import { AccessEventType, AccessResult, AuditAction, EbookStatus, IssueAuthority, IssueStatus, Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import type { LoanRecord, MappingValidator } from "./loanLifecycleService.js";

export type AdminLoanStatus = "active" | "expired" | "returned" | "revoked";

export type AdminLoanQuery = {
  page: number;
  limit: number;
  status?: AdminLoanStatus;
  search?: string;
  issuedFrom?: Date;
  issuedTo?: Date;
  expiresFrom?: Date;
  expiresTo?: Date;
  now: Date;
};

export type AdminLoanRecord = LoanRecord & {
  patronNameSnapshot: string | null;
  readingProgress: { lastOpenedAt: Date | null } | null;
  accessEvents: Array<{ id: string; eventType: AccessEventType; result: AccessResult; reasonCode: string | null; createdAt: Date }>;
  readerSessions: Array<{ id: string; expiresAt: Date; revokedAt: Date | null; lastActivityAt: Date | null; createdAt: Date }>;
};

export type AdminAuditRecord = {
  id: string;
  action: AuditAction;
  actorUsername: string;
  details: unknown;
  createdAt: Date;
};

export type AdminLoanListResult = {
  rows: AdminLoanRecord[];
  total: number;
  counts: Record<AdminLoanStatus, number>;
};

export interface AdminLoanRepository {
  list(query: AdminLoanQuery): Promise<AdminLoanListResult>;
  find(id: string): Promise<{ loan: AdminLoanRecord; audits: AdminAuditRecord[] } | null>;
  audit(input: { actor: string; action: AuditAction; loanId: string | null; result: "ALLOWED" | "DENIED"; reason?: string }): Promise<void>;
  revoke(id: string, actor: string, now: Date): Promise<{ kind: "updated" | "unchanged" | "not_found" | "not_allowed"; loan?: AdminLoanRecord; reason?: string }>;
  restore(id: string, actor: string, now: Date): Promise<{ kind: "updated" | "not_found" | "not_allowed"; loan?: AdminLoanRecord; reason?: string }>;
}

const adminLoanInclude = {
  ebook: true,
  readingProgress: { select: { lastOpenedAt: true } },
  accessEvents: { select: { id: true, eventType: true, result: true, reasonCode: true, createdAt: true }, orderBy: { createdAt: "desc" as const }, take: 100 },
  readerSessions: { select: { id: true, expiresAt: true, revokedAt: true, lastActivityAt: true, createdAt: true }, orderBy: { createdAt: "desc" as const }, take: 50 }
} as const;

const adminLoanListInclude = {
  ebook: true,
  readingProgress: { select: { lastOpenedAt: true } },
  accessEvents: { select: { id: true, eventType: true, result: true, reasonCode: true, createdAt: true }, orderBy: { createdAt: "desc" as const }, take: 1 },
  readerSessions: { select: { id: true, expiresAt: true, revokedAt: true, lastActivityAt: true, createdAt: true }, orderBy: { createdAt: "desc" as const }, take: 1 }
} as const;

function statusWhere(status: AdminLoanStatus, now: Date): Prisma.EbookIssueWhereInput {
  if (status === "active") return { status: IssueStatus.ACTIVE, expiresAt: { gt: now }, returnedAt: null, revokedAt: null };
  if (status === "expired") return { OR: [{ status: IssueStatus.EXPIRED }, { status: IssueStatus.ACTIVE, expiresAt: { lte: now } }], returnedAt: null, revokedAt: null };
  if (status === "returned") return { OR: [{ status: IssueStatus.RETURNED }, { returnedAt: { not: null } }] };
  return { OR: [{ status: IssueStatus.REVOKED }, { revokedAt: { not: null } }], returnedAt: null };
}

function baseWhere(query: AdminLoanQuery): Prisma.EbookIssueWhereInput {
  const search = query.search?.trim();
  const patronId = search && /^\d+$/.test(search) && Number.isSafeInteger(Number(search)) ? Number(search) : undefined;
  return {
    ...(query.issuedFrom || query.issuedTo ? { issuedAt: { gte: query.issuedFrom, lte: query.issuedTo } } : {}),
    ...(query.expiresFrom || query.expiresTo ? { expiresAt: { gte: query.expiresFrom, lte: query.expiresTo } } : {}),
    ...(search ? {
      OR: [
        { ebook: { titleCache: { contains: search, mode: "insensitive" } } },
        { ebook: { authorCache: { contains: search, mode: "insensitive" } } },
        { patronNameSnapshot: { contains: search, mode: "insensitive" } },
        ...(patronId ? [{ kohaPatronId: patronId }] : [])
      ]
    } : {})
  };
}

export const adminLoanRepository: AdminLoanRepository = {
  async list(query) {
    const base = baseWhere(query);
    const where = query.status ? { AND: [base, statusWhere(query.status, query.now)] } : base;
    const [rows, total, active, expired, returned, revoked] = await prisma.$transaction([
      prisma.ebookIssue.findMany({ where, include: adminLoanListInclude, orderBy: { issuedAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.ebookIssue.count({ where }),
      prisma.ebookIssue.count({ where: { AND: [base, statusWhere("active", query.now)] } }),
      prisma.ebookIssue.count({ where: { AND: [base, statusWhere("expired", query.now)] } }),
      prisma.ebookIssue.count({ where: { AND: [base, statusWhere("returned", query.now)] } }),
      prisma.ebookIssue.count({ where: { AND: [base, statusWhere("revoked", query.now)] } })
    ]);
    return { rows: rows as AdminLoanRecord[], total, counts: { active, expired, returned, revoked } };
  },

  async find(id) {
    const loan = await prisma.ebookIssue.findUnique({ where: { id }, include: adminLoanInclude });
    if (!loan) return null;
    const audits = await prisma.adminAuditLog.findMany({ where: { entityType: "EbookIssue", entityId: id }, orderBy: { createdAt: "desc" }, take: 100 });
    return { loan: loan as AdminLoanRecord, audits };
  },

  async audit(input) {
    await prisma.adminAuditLog.create({ data: { actorUsername: input.actor, action: input.action, entityType: "EbookIssue", entityId: input.loanId, details: { result: input.result, ...(input.reason ? { reason: input.reason } : {}) } } });
  },

  async revoke(id, actor, now) {
    return prisma.$transaction(async tx => {
      const current = await tx.ebookIssue.findUnique({ where: { id }, include: adminLoanInclude });
      if (!current) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_REVOKED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "NOT_FOUND" } } });
        return { kind: "not_found" as const };
      }
      if (current.authority === IssueAuthority.KOHA_PLUGIN) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_REVOKED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "PLUGIN_AUTHORITY" } } });
        return { kind: "not_allowed" as const, loan: current as AdminLoanRecord, reason: "Plugin-authoritative loans cannot be revoked by the portal." };
      }
      if (current.status === IssueStatus.REVOKED || current.revokedAt) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_REVOKED, entityType: "EbookIssue", entityId: id, details: { result: "ALLOWED", idempotent: true } } });
        return { kind: "unchanged" as const, loan: current as AdminLoanRecord };
      }
      if (current.status !== IssueStatus.ACTIVE || current.returnedAt || current.expiresAt <= now) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_REVOKED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "LOAN_NOT_ACTIVE" } } });
        return { kind: "not_allowed" as const, loan: current as AdminLoanRecord, reason: "Only an active, unexpired loan can be revoked." };
      }
      await tx.ebookIssue.update({ where: { id }, data: { status: IssueStatus.REVOKED, revokedAt: now } });
      await tx.readerSession.updateMany({ where: { issueId: id, revokedAt: null }, data: { revokedAt: now } });
      await tx.accessEvent.create({ data: { issueId: id, ebookId: current.ebookId, kohaPatronId: current.kohaPatronId, eventType: AccessEventType.ISSUE_REVOKED, result: AccessResult.ALLOWED, reasonCode: "LIBRARIAN_REVOKED" } });
      await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_REVOKED, entityType: "EbookIssue", entityId: id, details: { result: "ALLOWED" } } });
      const loan = await tx.ebookIssue.findUnique({ where: { id }, include: adminLoanInclude });
      return { kind: "updated" as const, loan: loan as AdminLoanRecord };
    });
  },

  async restore(id, actor, now) {
    return prisma.$transaction(async tx => {
      const current = await tx.ebookIssue.findUnique({ where: { id }, include: adminLoanInclude });
      if (!current) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_RESTORED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "NOT_FOUND" } } });
        return { kind: "not_found" as const };
      }
      if (current.authority === IssueAuthority.KOHA_PLUGIN) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_RESTORED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "PLUGIN_AUTHORITY" } } });
        return { kind: "not_allowed" as const, loan: current as AdminLoanRecord, reason: "Plugin-authoritative loans cannot be restored by the portal." };
      }
      if (current.status !== IssueStatus.REVOKED || !current.revokedAt || current.returnedAt || current.expiresAt <= now || current.kohaPatronId <= 0 || current.ebook.status !== EbookStatus.ACTIVE) {
        await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_RESTORED, entityType: "EbookIssue", entityId: id, details: { result: "DENIED", reason: "RESTORE_RULES_FAILED" } } });
        return { kind: "not_allowed" as const, loan: current as AdminLoanRecord, reason: "This loan cannot be restored because it is returned, expired, not revoked, or its eBook is inactive." };
      }
      await tx.ebookIssue.update({ where: { id }, data: { status: IssueStatus.ACTIVE, revokedAt: null } });
      await tx.adminAuditLog.create({ data: { actorUsername: actor, action: AuditAction.ISSUE_RESTORED, entityType: "EbookIssue", entityId: id, details: { result: "ALLOWED", readerSessionsReused: false } } });
      const loan = await tx.ebookIssue.findUnique({ where: { id }, include: adminLoanInclude });
      return { kind: "updated" as const, loan: loan as AdminLoanRecord };
    });
  }
};

export class AdminLoanError extends Error {
  constructor(public code: string, public status: number, message: string) {
    super(message);
    this.name = "AdminLoanError";
  }
}

export function adminLoanStatus(loan: AdminLoanRecord, now: Date): AdminLoanStatus {
  if (loan.status === IssueStatus.RETURNED || loan.returnedAt) return "returned";
  if (loan.status === IssueStatus.REVOKED || loan.revokedAt) return "revoked";
  if (loan.status === IssueStatus.EXPIRED || loan.expiresAt <= now) return "expired";
  return "active";
}

function lastAccessAt(loan: AdminLoanRecord) {
  const values = [loan.readingProgress?.lastOpenedAt, loan.readerSessions[0]?.lastActivityAt, loan.accessEvents[0]?.createdAt].filter((value): value is Date => !!value);
  return values.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
}

function safeSummary(loan: AdminLoanRecord, now: Date) {
  const status = adminLoanStatus(loan, now);
  return {
    loan_id: loan.id,
    title: loan.ebook.titleCache ?? "Unknown eBook",
    author: loan.ebook.authorCache ?? "Unknown Author",
    patron_name: loan.patronNameSnapshot ?? "Patron",
    patron_identifier: String(loan.kohaPatronId),
    issued_at: loan.issuedAt.toISOString(),
    expires_at: loan.expiresAt.toISOString(),
    status,
    returned_at: loan.returnedAt?.toISOString() ?? null,
    revoked_at: loan.revokedAt?.toISOString() ?? null,
    last_access_at: lastAccessAt(loan)?.toISOString() ?? null,
    can_revoke: status === "active",
    can_restore: status === "revoked" && loan.expiresAt > now && !loan.returnedAt && loan.ebook.status === EbookStatus.ACTIVE
  };
}

export async function listAdminLoans(input: Omit<AdminLoanQuery, "now"> & { actor: string; now?: Date; repository?: AdminLoanRepository }) {
  const repository = input.repository ?? adminLoanRepository;
  const now = input.now ?? new Date();
  try {
    const result = await repository.list({ page: input.page, limit: input.limit, status: input.status, search: input.search, issuedFrom: input.issuedFrom, issuedTo: input.issuedTo, expiresFrom: input.expiresFrom, expiresTo: input.expiresTo, now });
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_VIEWED, loanId: null, result: "ALLOWED", reason: "LOAN_LIST" });
    return { loans: result.rows.map(row => safeSummary(row, now)), pagination: { page: input.page, limit: input.limit, total: result.total, pages: Math.max(1, Math.ceil(result.total / input.limit)) }, counts: result.counts };
  } catch (error) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_VIEWED, loanId: null, result: "DENIED", reason: "LOAN_LIST_FAILED" }).catch(() => undefined);
    throw error;
  }
}

export async function getAdminLoanDetail(input: { id: string; actor: string; now?: Date; validateMapping: MappingValidator; repository?: AdminLoanRepository }) {
  const repository = input.repository ?? adminLoanRepository;
  const now = input.now ?? new Date();
  const found = await repository.find(input.id);
  if (!found) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_VIEWED, loanId: input.id, result: "DENIED", reason: "NOT_FOUND" });
    throw new AdminLoanError("ADMIN_LOAN_NOT_FOUND", 404, "Loan not found.");
  }
  let mappingValid = false;
  try { mappingValid = await input.validateMapping(found.loan); } catch (error) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_VIEWED, loanId: input.id, result: "DENIED", reason: "MAPPING_CHECK_FAILED" });
    throw error;
  }
  await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_VIEWED, loanId: input.id, result: "ALLOWED" });
  const summary = safeSummary(found.loan, now);
  const activeSessions = found.loan.readerSessions.filter(session => !session.revokedAt && session.expiresAt > now).length;
  return {
    loan: { ...summary, mapping_valid: mappingValid, can_restore: summary.can_restore && mappingValid },
    reader_sessions: {
      active: activeSessions,
      revoked: found.loan.readerSessions.filter(session => !!session.revokedAt).length,
      expired: found.loan.readerSessions.filter(session => !session.revokedAt && session.expiresAt <= now).length,
      last_activity_at: lastAccessAt(found.loan)?.toISOString() ?? null
    },
    access_history: found.loan.accessEvents.map(event => ({ event_id: event.id, event_type: event.eventType.toLowerCase(), result: event.result.toLowerCase(), reason: event.reasonCode, occurred_at: event.createdAt.toISOString() })),
    audit_events: found.audits.map(audit => ({ audit_id: audit.id, action: audit.action.toLowerCase(), librarian: audit.actorUsername, result: typeof audit.details === "object" && audit.details && "result" in audit.details ? String((audit.details as { result?: unknown }).result ?? "RECORDED").toLowerCase() : "recorded", occurred_at: audit.createdAt.toISOString() }))
  };
}

export async function revokeAdminLoan(input: { id: string; actor: string; now?: Date; repository?: AdminLoanRepository }) {
  const result = await (input.repository ?? adminLoanRepository).revoke(input.id, input.actor, input.now ?? new Date());
  if (result.kind === "not_found") throw new AdminLoanError("ADMIN_LOAN_NOT_FOUND", 404, "Loan not found.");
  if (result.kind === "not_allowed") throw new AdminLoanError("LOAN_REVOKE_NOT_ALLOWED", 409, result.reason ?? "This loan cannot be revoked.");
  return { loan: safeSummary(result.loan!, input.now ?? new Date()), idempotent: result.kind === "unchanged" };
}

export async function restoreAdminLoan(input: { id: string; actor: string; now?: Date; validateMapping: MappingValidator; repository?: AdminLoanRepository }) {
  const repository = input.repository ?? adminLoanRepository;
  const now = input.now ?? new Date();
  const found = await repository.find(input.id);
  if (!found) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_RESTORED, loanId: input.id, result: "DENIED", reason: "NOT_FOUND" });
    throw new AdminLoanError("ADMIN_LOAN_NOT_FOUND", 404, "Loan not found.");
  }
  if (adminLoanStatus(found.loan, now) !== "revoked" || found.loan.returnedAt || found.loan.expiresAt <= now || found.loan.kohaPatronId <= 0 || found.loan.ebook.status !== EbookStatus.ACTIVE) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_RESTORED, loanId: input.id, result: "DENIED", reason: "RESTORE_RULES_FAILED" });
    throw new AdminLoanError("LOAN_RESTORE_NOT_ALLOWED", 409, "This loan cannot be restored because it is returned, expired, not revoked, or its eBook is inactive.");
  }
  if (!await input.validateMapping(found.loan)) {
    await repository.audit({ actor: input.actor, action: AuditAction.ISSUE_RESTORED, loanId: input.id, result: "DENIED", reason: "MAPPING_INVALID" });
    throw new AdminLoanError("LOAN_RESTORE_MAPPING_INVALID", 409, "This loan cannot be restored because its eBook file mapping is not valid.");
  }
  const result = await repository.restore(input.id, input.actor, now);
  if (result.kind === "not_found") throw new AdminLoanError("ADMIN_LOAN_NOT_FOUND", 404, "Loan not found.");
  if (result.kind === "not_allowed") throw new AdminLoanError("LOAN_RESTORE_NOT_ALLOWED", 409, result.reason ?? "This loan cannot be restored.");
  return { loan: safeSummary(result.loan!, now) };
}
