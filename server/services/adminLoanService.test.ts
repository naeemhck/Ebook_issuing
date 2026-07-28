import { describe, expect, it } from "vitest";
import { AccessEventType, AccessResult, AuditAction, EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import { AdminLoanError, getAdminLoanDetail, listAdminLoans, restoreAdminLoan, revokeAdminLoan, type AdminAuditRecord, type AdminLoanQuery, type AdminLoanRecord, type AdminLoanRepository } from "./adminLoanService.js";

const now = new Date("2026-07-16T12:00:00.000Z");

function loan(id: string, status: IssueStatus = IssueStatus.ACTIVE, overrides: Partial<AdminLoanRecord> = {}): AdminLoanRecord {
  return {
    id,
    ebookId: `ebook-${id}`,
    kohaPatronId: id === "other" ? 99 : 53,
    patronNameSnapshot: id === "other" ? "Other Patron" : "Test Student",
    issuedAt: new Date("2026-07-10T12:00:00.000Z"),
    expiresAt: new Date("2026-07-20T12:00:00.000Z"),
    returnedAt: status === IssueStatus.RETURNED ? new Date("2026-07-15T12:00:00.000Z") : null,
    revokedAt: status === IssueStatus.REVOKED ? new Date("2026-07-15T12:00:00.000Z") : null,
    expiredAt: null,
    status,
    authority: IssueAuthority.LOCAL,
    pluginLoanId: null,
    pluginRequestId: null,
    rowVersion: null,
    ebook: { id: `ebook-${id}`, kohaBiblioId: 1, titleCache: id === "other" ? "Other Book" : `Database Systems ${id}`, authorCache: "Library Author", status: EbookStatus.ACTIVE, downloadAllowed: false },
    readingProgress: { lastOpenedAt: new Date("2026-07-16T10:00:00.000Z") },
    accessEvents: [{ id: `event-${id}`, eventType: AccessEventType.READER_OPENED, result: AccessResult.ALLOWED, reasonCode: null, createdAt: new Date("2026-07-16T10:00:00.000Z") }],
    readerSessions: [{ id: `session-${id}`, expiresAt: new Date("2026-07-16T13:00:00.000Z"), revokedAt: status === IssueStatus.REVOKED ? new Date("2026-07-15T12:00:00.000Z") : null, lastActivityAt: new Date("2026-07-16T10:00:00.000Z"), createdAt: new Date("2026-07-16T09:00:00.000Z") }],
    ...overrides
  };
}

function fakeRepository(initial: AdminLoanRecord[]) {
  const rows = new Map(initial.map(item => [item.id, item]));
  const audits: AdminAuditRecord[] = [];
  const repository: AdminLoanRepository = {
    async list(query: AdminLoanQuery) {
      let values = [...rows.values()];
      if (query.status) values = values.filter(item => item.status.toLowerCase() === query.status);
      if (query.search) { const needle = query.search.toLowerCase(); values = values.filter(item => `${item.ebook.titleCache} ${item.ebook.authorCache} ${item.patronNameSnapshot} ${item.kohaPatronId}`.toLowerCase().includes(needle)); }
      if (query.issuedFrom) values = values.filter(item => item.issuedAt >= query.issuedFrom!);
      if (query.issuedTo) values = values.filter(item => item.issuedAt <= query.issuedTo!);
      const total = values.length;
      const page = values.slice((query.page - 1) * query.limit, query.page * query.limit);
      const all = [...rows.values()];
      return { rows: page, total, counts: { active: all.filter(item => item.status === IssueStatus.ACTIVE).length, expired: all.filter(item => item.status === IssueStatus.EXPIRED).length, returned: all.filter(item => item.status === IssueStatus.RETURNED).length, revoked: all.filter(item => item.status === IssueStatus.REVOKED).length } };
    },
    async find(id) { const item = rows.get(id); return item ? { loan: item, audits: audits.filter(audit => audit.id.includes(id)) } : null; },
    async audit(input) { audits.push({ id: `audit-${input.loanId ?? "list"}-${audits.length}`, action: input.action, actorUsername: input.actor, details: { result: input.result, reason: input.reason }, createdAt: now }); },
    async revoke(id, actor, at) {
      const item = rows.get(id); if (!item) { await repository.audit({ actor, action: AuditAction.ISSUE_REVOKED, loanId: id, result: "DENIED", reason: "NOT_FOUND" }); return { kind: "not_found" }; }
      if (item.status === IssueStatus.REVOKED) { await repository.audit({ actor, action: AuditAction.ISSUE_REVOKED, loanId: id, result: "ALLOWED" }); return { kind: "unchanged", loan: item }; }
      if (item.status !== IssueStatus.ACTIVE) return { kind: "not_allowed", loan: item, reason: "Only an active loan can be revoked." };
      const updated = { ...item, status: IssueStatus.REVOKED, revokedAt: at, readerSessions: item.readerSessions.map(session => ({ ...session, revokedAt: at })) }; rows.set(id, updated); await repository.audit({ actor, action: AuditAction.ISSUE_REVOKED, loanId: id, result: "ALLOWED" }); return { kind: "updated", loan: updated };
    },
    async restore(id, actor, at) {
      const item = rows.get(id); if (!item) return { kind: "not_found" };
      if (item.status !== IssueStatus.REVOKED || item.expiresAt <= at || item.returnedAt) return { kind: "not_allowed", loan: item, reason: "Restore rules failed." };
      const updated = { ...item, status: IssueStatus.ACTIVE, revokedAt: null }; rows.set(id, updated); await repository.audit({ actor, action: AuditAction.ISSUE_RESTORED, loanId: id, result: "ALLOWED" }); return { kind: "updated", loan: updated };
    }
  };
  return { repository, rows, audits };
}

describe("admin loan service", () => {
  it("paginates and returns operational totals", async () => {
    const fake = fakeRepository(Array.from({ length: 25 }, (_, index) => loan(`loan-${index + 1}`)));
    const result = await listAdminLoans({ actor: "librarian", page: 2, limit: 10, now, repository: fake.repository });
    expect(result.loans).toHaveLength(10);
    expect(result.pagination).toEqual({ page: 2, limit: 10, total: 25, pages: 3 });
    expect(result.counts.active).toBe(25);
    expect(fake.audits).toContainEqual(expect.objectContaining({ action: AuditAction.ISSUE_VIEWED, actorUsername: "librarian" }));
  });

  it("forwards server-side status, date, title, and patron searches", async () => {
    const fake = fakeRepository([loan("active"), loan("revoked", IssueStatus.REVOKED), loan("other")]);
    const byStatus = await listAdminLoans({ actor: "staff", page: 1, limit: 20, status: "revoked", now, repository: fake.repository });
    const byTitle = await listAdminLoans({ actor: "staff", page: 1, limit: 20, search: "database systems active", now, repository: fake.repository });
    const byPatron = await listAdminLoans({ actor: "staff", page: 1, limit: 20, search: "Other Patron", issuedFrom: new Date("2026-07-01"), issuedTo: new Date("2026-07-31"), now, repository: fake.repository });
    expect(byStatus.loans.map(item => item.loan_id)).toEqual(["revoked"]);
    expect(byTitle.loans.map(item => item.loan_id)).toEqual(["active"]);
    expect(byPatron.loans.map(item => item.loan_id)).toEqual(["other"]);
  });

  it("normalizes detail and excludes storage, token, path, and raw patron fields", async () => {
    const fake = fakeRepository([loan("detail")]);
    const result = await getAdminLoanDetail({ id: "detail", actor: "staff", now, validateMapping: async () => true, repository: fake.repository });
    expect(result.loan).toMatchObject({ loan_id: "detail", mapping_valid: true, patron_identifier: "53" });
    expect(result.reader_sessions.active).toBe(1);
    expect(JSON.stringify(result)).not.toMatch(/storageKey|internal\.pdf|tokenHash|password|oauth|kohaPatronId|readerSessions/i);
    expect(fake.audits).toContainEqual(expect.objectContaining({ action: AuditAction.ISSUE_VIEWED, actorUsername: "staff" }));
  });

  it("revokes once, revokes reader sessions, and keeps repeated revoke idempotent", async () => {
    const fake = fakeRepository([loan("revoke")]);
    const first = await revokeAdminLoan({ id: "revoke", actor: "staff", now, repository: fake.repository });
    const second = await revokeAdminLoan({ id: "revoke", actor: "staff", now, repository: fake.repository });
    expect(first.loan.status).toBe("revoked");
    expect(second.idempotent).toBe(true);
    expect(fake.rows.get("revoke")?.readerSessions[0].revokedAt).toEqual(now);
    expect(fake.audits.filter(audit => audit.action === AuditAction.ISSUE_REVOKED)).toHaveLength(2);
  });

  it("restores only a valid revoked, unexpired, mapped loan", async () => {
    const fake = fakeRepository([loan("valid", IssueStatus.REVOKED), loan("returned", IssueStatus.RETURNED)]);
    await expect(restoreAdminLoan({ id: "valid", actor: "staff", now, validateMapping: async () => false, repository: fake.repository })).rejects.toMatchObject({ status: 409, code: "LOAN_RESTORE_MAPPING_INVALID" });
    await expect(restoreAdminLoan({ id: "returned", actor: "staff", now, validateMapping: async () => true, repository: fake.repository })).rejects.toBeInstanceOf(AdminLoanError);
    const restored = await restoreAdminLoan({ id: "valid", actor: "staff", now, validateMapping: async () => true, repository: fake.repository });
    expect(restored.loan.status).toBe("active");
    expect(fake.rows.get("valid")?.readerSessions[0].revokedAt).not.toBeNull();
    expect(fake.audits.some(audit => audit.action === AuditAction.ISSUE_RESTORED)).toBe(true);
  });
});
