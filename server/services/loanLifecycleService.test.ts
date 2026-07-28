import { describe, expect, it, vi } from "vitest";
import { EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import {
  authorizeLoanAccess,
  listPatronLoans,
  LoanAccessError,
  returnLoan,
  type LoanRecord,
  type LoanRepository
} from "./loanLifecycleService.js";

const now = new Date("2026-07-16T12:00:00.000Z");

function record(overrides: Partial<LoanRecord> = {}): LoanRecord {
  return {
    id: "loan-1",
    ebookId: "ebook-1",
    kohaPatronId: 53,
    issuedAt: new Date("2026-07-10T12:00:00.000Z"),
    expiresAt: new Date("2026-07-20T12:00:00.000Z"),
    returnedAt: null,
    revokedAt: null,
    expiredAt: null,
    renewalCount: 0,
    status: IssueStatus.ACTIVE,
    authority: IssueAuthority.LOCAL,
    pluginLoanId: null,
    pluginRequestId: null,
    rowVersion: null,
    ebook: {
      id: "ebook-1",
      kohaBiblioId: 1,
      titleCache: "Test title",
      authorCache: "Test author",
      status: EbookStatus.ACTIVE,
      downloadAllowed: false
    },
    ...overrides
  };
}

function fakeRepository(initial: LoanRecord[]) {
  const rows = new Map(initial.map(loan => [loan.id, loan]));
  let listedPatron: number | null = null;
  const repository: LoanRepository = {
    findIssue: async id => rows.get(id) ?? null,
    listPatronIssues: async patronId => {
      listedPatron = patronId;
      return [...rows.values()].filter(loan => loan.kohaPatronId === patronId);
    },
    expireIssue: async (id, at) => {
      const loan = rows.get(id);
      if (!loan) return null;
      const expired = { ...loan, status: IssueStatus.EXPIRED, revokedAt: loan.revokedAt ?? at };
      rows.set(id, expired);
      return expired;
    },
    returnActiveIssue: async (id, at) => {
      const loan = rows.get(id);
      if (!loan) return null;
      const returned = { ...loan, status: IssueStatus.RETURNED, returnedAt: at, revokedAt: at };
      rows.set(id, returned);
      return returned;
    }
  };
  return { repository, rows, listedPatron: () => listedPatron };
}

describe("loan lifecycle service", () => {
  it("lists only the authenticated patron's normalized loans without internal fields", async () => {
    const fake = fakeRepository([record({ readingProgress: { locationType: "PAGE", locationValue: "12", totalSeconds: 125 } }), record({ id: "other", kohaPatronId: 99 })]);
    const loans = await listPatronLoans({ patronId: 53, now, validateMapping: async () => true, repository: fake.repository });
    expect(fake.listedPatron()).toBe(53);
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({ loan_id: "loan-1", status: "active", can_read: true, can_return: true, reader_issue_id: "loan-1", reading_progress: { locationType: "PAGE", locationValue: "12", totalSeconds: 125 } });
    expect(JSON.stringify(loans[0])).not.toMatch(/kohaPatronId|storageKey|token|path|pluginLoanId|rowVersion|authority/i);
  });

  it("allows only an active, owned, currently mapped loan", async () => {
    const fake = fakeRepository([record()]);
    await expect(authorizeLoanAccess({ loanId: "loan-1", patronId: 53, ebookId: "ebook-1", now, validateMapping: async () => true, repository: fake.repository })).resolves.toMatchObject({ allowed: true, reason: "ACTIVE" });
    await expect(authorizeLoanAccess({ loanId: "loan-1", patronId: 99, now, repository: fake.repository })).rejects.toMatchObject({ status: 403, reason: "WRONG_PATRON" });
    await expect(authorizeLoanAccess({ loanId: "loan-1", patronId: 53, now, validateMapping: async () => false, repository: fake.repository })).rejects.toMatchObject({ status: 409, reason: "INVALID_MAPPING" });
  });

  it("reconciles expiry and denies reader access", async () => {
    const expired = record({ expiresAt: new Date("2026-07-16T11:59:59.000Z") });
    const fake = fakeRepository([expired]);
    await expect(authorizeLoanAccess({ loanId: expired.id, patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({ status: 403, reason: "EXPIRED" });
    expect(fake.rows.get(expired.id)?.status).toBe(IssueStatus.EXPIRED);
  });

  it("denies access after a return", async () => {
    const returned = record({ status: IssueStatus.RETURNED, returnedAt: new Date("2026-07-15T12:00:00.000Z") });
    const fake = fakeRepository([returned]);
    await expect(authorizeLoanAccess({ loanId: returned.id, patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({ status: 403, reason: "RETURNED" });
  });

  it("returns an active loan immediately and treats a repeated return as success", async () => {
    const fake = fakeRepository([record()]);
    const first = await returnLoan({ loanId: "loan-1", patronId: 53, now, repository: fake.repository });
    const second = await returnLoan({ loanId: "loan-1", patronId: 53, now, repository: fake.repository });
    expect(first.normalized.status).toBe("returned");
    expect(first.loan.revokedAt).toEqual(now);
    expect(second.normalized.status).toBe("returned");
    expect(second.normalized.can_read).toBe(false);
    expect(second.normalized.can_return).toBe(false);
  });

  it("keeps LOCAL return on the existing path without calling authoritative return", async () => {
    const fake = fakeRepository([record()]);
    const authoritativeReturn = vi.fn();
    const result = await returnLoan({
      loanId: "loan-1",
      patronId: 53,
      now,
      repository: fake.repository,
      pluginReturnsEnabled: true,
      authoritativeReturn,
    });
    expect(authoritativeReturn).not.toHaveBeenCalled();
    expect(result.normalized.status).toBe("returned");
    expect(fake.rows.get("loan-1")?.authority ?? IssueAuthority.LOCAL).toBe(IssueAuthority.LOCAL);
  });

  it("does not reveal whether another patron's loan can be returned", async () => {
    const fake = fakeRepository([record()]);
    await expect(returnLoan({ loanId: "loan-1", patronId: 99, now, repository: fake.repository })).rejects.toBeInstanceOf(LoanAccessError);
    await expect(returnLoan({ loanId: "missing", patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({ status: 404, reason: "MISSING_LOAN" });
  });

  it("denies reader access and can_read for KOHA_PLUGIN authoritative shadows", async () => {
    const pluginLoan = record({
      id: "plugin-loan-1",
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 1,
      pluginRequestId: 7,
      rowVersion: 1,
      status: IssueStatus.ACTIVE
    });
    const fake = fakeRepository([pluginLoan]);
    const loans = await listPatronLoans({ patronId: 53, now, validateMapping: async () => true, repository: fake.repository });
    expect(loans[0]).toMatchObject({ loan_id: "plugin-loan-1", status: "active", can_read: false, can_return: false });
    const loansWithReturns = await listPatronLoans({
      patronId: 53,
      now,
      validateMapping: async () => true,
      repository: fake.repository,
      pluginReturnsEnabled: true,
    });
    expect(loansWithReturns[0]).toMatchObject({ can_read: false, can_return: true });
    await expect(
      authorizeLoanAccess({ loanId: "plugin-loan-1", patronId: 53, ebookId: "ebook-1", now, validateMapping: async () => true, repository: fake.repository })
    ).rejects.toMatchObject({ status: 403, code: "LOAN_ACCESS_DENIED", reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED" });
    await expect(returnLoan({ loanId: "plugin-loan-1", patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({
      status: 403,
      code: "LOAN_ACCESS_DENIED",
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED"
    });
    await expect(returnLoan({ loanId: "plugin-loan-1", patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({
      message: "You do not have access to this loan."
    });
    expect(fake.rows.get("plugin-loan-1")?.status).toBe(IssueStatus.ACTIVE);
  });

  it("treats RENEWAL_PENDING as non-readable without local expiry mutation", async () => {
    const pending = record({ status: IssueStatus.RENEWAL_PENDING, authority: IssueAuthority.KOHA_PLUGIN, pluginLoanId: 2 });
    const fake = fakeRepository([pending]);
    const loans = await listPatronLoans({ patronId: 53, now, validateMapping: async () => true, repository: fake.repository });
    expect(loans[0]).toMatchObject({ status: "invalid", can_read: false });
    await expect(authorizeLoanAccess({ loanId: pending.id, patronId: 53, now, repository: fake.repository })).rejects.toMatchObject({
      code: "LOAN_ACCESS_DENIED",
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED"
    });
  });

  it.each([
    IssueStatus.ACTIVE,
    IssueStatus.RENEWAL_PENDING,
    IssueStatus.RETURNED,
    IssueStatus.EXPIRED,
    IssueStatus.REVOKED
  ] as const)("denies KOHA_PLUGIN %s with public LOAN_ACCESS_DENIED only", async status => {
    const pluginLoan = record({
      id: `plugin-${status}`,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 100 + Object.values(IssueStatus).indexOf(status),
      status,
      returnedAt: status === IssueStatus.RETURNED ? now : null,
      revokedAt: status === IssueStatus.REVOKED ? now : null,
      expiredAt: status === IssueStatus.EXPIRED ? now : null
    });
    const fake = fakeRepository([pluginLoan]);
    await expect(
      authorizeLoanAccess({
        loanId: pluginLoan.id,
        patronId: 53,
        ebookId: "ebook-1",
        now,
        validateMapping: async () => true,
        repository: fake.repository
      })
    ).rejects.toMatchObject({
      status: 403,
      code: "LOAN_ACCESS_DENIED",
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED",
      message: "You do not have access to this loan."
    });
    expect(JSON.stringify({ code: "LOAN_ACCESS_DENIED", message: "You do not have access to this loan." })).not.toMatch(
      /KOHA_PLUGIN|pluginLoanId|pluginRequestId|AUTHORITATIVE_ACCESS_NOT_ENABLED|authority/i
    );
  });
});
