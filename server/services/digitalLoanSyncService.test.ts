import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import {
  AUTHORITATIVE_LOAN_PAGE_CAP,
  AUTHORITATIVE_LOAN_PER_PAGE,
  LoanSyncError,
  syncAuthoritativeLoansForPatron,
} from "./digitalLoanSyncService.js";
import { authorizeLoanAccess } from "./loanLifecycleService.js";

const portalRequestId = "3e5e9b3c-6e6d-4219-ab4c-71a316c663b1";
const ebookId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const now = new Date("2026-07-25T12:00:00.000Z");

const patron: SafePatronUser = {
  role: "PATRON",
  kohaPatronId: "50",
  cardnumber: "student50",
  firstname: "Test",
  surname: "Patron",
  categoryCode: "ST",
  branchCode: "MAIN",
  department: "Computing",
  email: "patron@example.test",
};

function upstream(overrides: Partial<KohaDigitalLoan> = {}): KohaDigitalLoan {
  return {
    loan_id: 1,
    request_id: 7,
    portal_request_id: portalRequestId,
    patron_id: 50,
    biblio_id: 1,
    status: "ACTIVE",
    started_at: "2026-07-24T17:27:14.000Z",
    due_at: "2026-08-07T17:27:14.000Z",
    returned_at: null,
    revoked_at: null,
    expired_at: null,
    renewal_count: 0,
    row_version: 1,
    created_at: "2026-07-24T17:27:14.000Z",
    updated_at: "2026-07-24T17:27:14.000Z",
    ...overrides,
  };
}

function requestShadow(overrides: Record<string, unknown> = {}) {
  return {
    id: portalRequestId,
    kohaPatronId: 50,
    patronCardnumberSnapshot: "student50",
    patronNameSnapshot: "Test Patron",
    patronCategoryCodeSnapshot: "ST",
    departmentSnapshot: "Computing",
    branchCodeSnapshot: "MAIN",
    ebookId,
    issueId: null,
    status: "APPROVED",
    ebook: {
      id: ebookId,
      kohaBiblioId: 1,
      titleCache: "Plugin Title",
      authorCache: "Plugin Author",
      status: EbookStatus.ACTIVE,
      downloadAllowed: false,
    },
    ...overrides,
  };
}

function createMemoryDb(seed: {
  request?: ReturnType<typeof requestShadow> | null;
  issues?: any[];
} = {}) {
  const requests = new Map<string, any>();
  if (seed.request !== null) {
    const row = seed.request ?? requestShadow();
    requests.set(row.id, row);
  }
  const issues = [...(seed.issues ?? [])];
  let writeFail = false;

  const api = {
    failNextWrite() { writeFail = true; },
    ebookAccessRequest: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => requests.get(where.id) ?? null),
    },
    ebookIssue: {
      findUnique: vi.fn(async ({ where }: { where: { pluginLoanId?: number; id?: string } }) => {
        if (where.pluginLoanId !== undefined) return issues.find(row => row.pluginLoanId === where.pluginLoanId) ?? null;
        return issues.find(row => row.id === where.id) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where: any }) => {
        return issues.filter(row => {
          if (where.kohaPatronId !== undefined && row.kohaPatronId !== where.kohaPatronId) return false;
          if (where.authority !== undefined && row.authority !== where.authority) return false;
          if (where.pluginLoanId?.in) return where.pluginLoanId.in.includes(row.pluginLoanId);
          if (where.pluginLoanId?.notIn) {
            if (row.pluginLoanId == null) return false;
            return !where.pluginLoanId.notIn.includes(row.pluginLoanId);
          }
          if (where.pluginLoanId?.not !== undefined && row.pluginLoanId == null) return false;
          return true;
        }).map(row => ({
          ...row,
          ebook: row.ebook ?? requests.values().next().value?.ebook,
          readingProgress: row.readingProgress ?? null,
        }));
      }),
      create: vi.fn(async ({ data }: { data: any }) => {
        if (writeFail) throw new Error("write failed");
        const created = {
          id: data.id ?? `local-${issues.length + 1}`,
          readingProgress: null,
          ebook: [...requests.values()].find(row => row.ebookId === data.ebookId)?.ebook,
          ...data,
        };
        issues.push(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: any }) => {
        if (writeFail) throw new Error("write failed");
        const index = issues.findIndex(row => row.id === where.id);
        if (index < 0) throw new Error("missing");
        issues[index] = { ...issues[index], ...data };
        return issues[index];
      }),
    },
    $transaction: vi.fn(async (fn: (tx: typeof api) => Promise<unknown>) => fn(api)),
  };
  return { api: api as any, issues, requests };
}

function clientFor(pages: Array<{ loans: KohaDigitalLoan[]; pagination: { page: number; per_page: number; total: number; total_pages: number } }>) {
  const calls: Array<{ page: number; perPage: number; correlationId: string; patronId: number }> = [];
  return {
    calls,
    client: {
      listPatronDigitalLoans: vi.fn(async (command: { page: number; perPage: number; correlationId: string; patronId: number }) => {
        calls.push(command);
        const page = pages[command.page - 1];
        if (!page) {
          return { ok: false as const, httpStatus: 500, code: "INTERNAL_ERROR" as const, message: "missing page", retryable: true };
        }
        return { ok: true as const, httpStatus: 200 as const, response: page };
      }),
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("authoritative loan pagination", () => {
  it("retrieves one page with per_page=100", async () => {
    const { client, calls } = clientFor([{
      loans: [upstream()],
      pagination: { page: 1, per_page: AUTHORITATIVE_LOAN_PER_PAGE, total: 1, total_pages: 1 },
    }]);
    const { api } = createMemoryDb();
    await syncAuthoritativeLoansForPatron(patron, { client, db: api, now, randomUUID: () => "11111111-1111-4111-8111-111111111111" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ page: 1, perPage: 100, patronId: 50 });
  });

  it("retrieves multiple pages with a fresh correlation ID each time", async () => {
    const loanA = upstream({ loan_id: 1 });
    const loanB = upstream({ loan_id: 2, portal_request_id: portalRequestId });
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ];
    const { client, calls } = clientFor([
      { loans: [loanA], pagination: { page: 1, per_page: 100, total: 2, total_pages: 2 } },
      { loans: [loanB], pagination: { page: 2, per_page: 100, total: 2, total_pages: 2 } },
    ]);
    const { api, requests } = createMemoryDb();
    requests.set(portalRequestId, requestShadow());
    const result = await syncAuthoritativeLoansForPatron(patron, {
      client,
      db: api,
      now,
      randomUUID: () => ids.shift() ?? "33333333-3333-4333-8333-333333333333",
    });
    expect(calls.map(call => call.correlationId)).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    expect(result.map(loan => loan.loan_id)).toHaveLength(2);
  });

  it("accepts total_pages zero with an empty list", async () => {
    const { client } = clientFor([{
      loans: [],
      pagination: { page: 1, per_page: 100, total: 0, total_pages: 0 },
    }]);
    const { api } = createMemoryDb({ request: null });
    await expect(syncAuthoritativeLoansForPatron(patron, { client, db: api, now })).resolves.toEqual([]);
  });

  it("fails closed on inconsistent totals, duplicate IDs, and page-cap overflow", async () => {
    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 2, total_pages: 1 },
      }]).client,
      db: createMemoryDb().api,
      now,
    })).rejects.toMatchObject({ diagnostic: "koha_loan_pagination_invalid" });

    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([
        { loans: [upstream({ loan_id: 1 })], pagination: { page: 1, per_page: 100, total: 2, total_pages: 2 } },
        { loans: [upstream({ loan_id: 1 })], pagination: { page: 2, per_page: 100, total: 2, total_pages: 2 } },
      ]).client,
      db: createMemoryDb().api,
      now,
    })).rejects.toMatchObject({ diagnostic: "koha_loan_duplicate" });

    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [],
        pagination: { page: 1, per_page: 100, total: 0, total_pages: AUTHORITATIVE_LOAN_PAGE_CAP + 1 },
      }]).client,
      db: createMemoryDb().api,
      now,
    })).rejects.toMatchObject({ diagnostic: "koha_loan_pagination_invalid" });
  });
});

describe("authoritative loan synchronization", () => {
  it("does not call Koha when the trusted patron mapping is invalid", async () => {
    const { client } = clientFor([]);
    await expect(syncAuthoritativeLoansForPatron({ ...patron, kohaPatronId: "0" }, { client, db: createMemoryDb().api, now }))
      .rejects.toBeInstanceOf(LoanSyncError);
    expect(client.listPatronDigitalLoans).not.toHaveBeenCalled();
  });

  it("creates a KOHA_PLUGIN shadow and returns can_read=false", async () => {
    const { client } = clientFor([{
      loans: [upstream()],
      pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
    }]);
    const { api, issues } = createMemoryDb();
    const loans = await syncAuthoritativeLoansForPatron(patron, { client, db: api, now });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 1,
      pluginRequestId: 7,
      renewalCount: 0,
      status: IssueStatus.ACTIVE,
      rowVersion: 1,
    });
    expect(loans[0]).toMatchObject({
      ebook_id: ebookId,
      can_read: false,
      status: "active",
    });
    expect(JSON.stringify(loans[0])).not.toMatch(/authority|pluginLoanId|pluginRequestId|rowVersion|portal_request/i);
  });

  it("updates when rowVersion increases and stays idempotent when equal", async () => {
    const existing = {
      id: "shadow-1",
      ebookId,
      kohaPatronId: 50,
      issuedAt: new Date("2026-07-24T17:27:14.000Z"),
      expiresAt: new Date("2026-08-07T17:27:14.000Z"),
      returnedAt: null,
      revokedAt: null,
      expiredAt: null,
      renewalCount: 0,
      status: IssueStatus.ACTIVE,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 1,
      pluginRequestId: 7,
      rowVersion: 1,
      readingProgress: { locationType: "PAGE", locationValue: "3", totalSeconds: 12 },
      ebook: requestShadow().ebook,
    };
    const { api, issues } = createMemoryDb({ issues: [existing] });
    const first = await syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: api,
      now,
    });
    expect(api.ebookIssue.update).not.toHaveBeenCalled();
    expect(first[0].loan_id).toBe("shadow-1");
    expect(first[0].reading_progress).toEqual({ locationType: "PAGE", locationValue: "3", totalSeconds: 12 });

    await syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream({ row_version: 2, renewal_count: 1, status: "RENEWAL_PENDING" })],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: api,
      now,
    });
    expect(issues[0]).toMatchObject({ rowVersion: 2, renewalCount: 1, status: IssueStatus.RENEWAL_PENDING });
  });

  it("fails closed on rowVersion regression and LOCAL pluginLoanId conflict", async () => {
    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream({ row_version: 1 })],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: createMemoryDb({
        issues: [{
          id: "shadow-1",
          ebookId,
          kohaPatronId: 50,
          issuedAt: new Date("2026-07-24T17:27:14.000Z"),
          expiresAt: new Date("2026-08-07T17:27:14.000Z"),
          returnedAt: null,
          revokedAt: null,
          expiredAt: null,
          renewalCount: 0,
          status: IssueStatus.ACTIVE,
          authority: IssueAuthority.KOHA_PLUGIN,
          pluginLoanId: 1,
          pluginRequestId: 7,
          rowVersion: 3,
          ebook: requestShadow().ebook,
        }],
      }).api,
      now,
    })).rejects.toMatchObject({ diagnostic: "koha_loan_row_version_regression" });

    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: createMemoryDb({
        issues: [{
          id: "local-1",
          ebookId,
          kohaPatronId: 50,
          authority: IssueAuthority.LOCAL,
          pluginLoanId: 1,
          pluginRequestId: null,
          rowVersion: null,
          issuedAt: new Date(),
          expiresAt: new Date(),
          returnedAt: null,
          revokedAt: null,
          expiredAt: null,
          renewalCount: 0,
          status: IssueStatus.ACTIVE,
          ebook: requestShadow().ebook,
        }],
      }).api,
      now,
    })).rejects.toMatchObject({ diagnostic: "local_shadow_conflict" });
  });

  it("rejects missing request, patron mismatch, and biblio mismatch", async () => {
    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: createMemoryDb({ request: null }).api,
      now,
    })).rejects.toMatchObject({ diagnostic: "loan_request_shadow_missing" });

    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: createMemoryDb({ request: requestShadow({ kohaPatronId: 99 }) }).api,
      now,
    })).rejects.toMatchObject({ diagnostic: "loan_request_patron_mismatch" });

    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: createMemoryDb({
        request: requestShadow({ ebook: { ...requestShadow().ebook, kohaBiblioId: 99 } }),
      }).api,
      now,
    })).rejects.toMatchObject({ diagnostic: "loan_biblio_mismatch" });
  });

  it("rolls back when a write fails and leaves no partial creates", async () => {
    const { api, issues } = createMemoryDb();
    api.failNextWrite();
    await expect(syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: api,
      now,
    })).rejects.toMatchObject({ diagnostic: "local_shadow_write_failed" });
    expect(issues).toHaveLength(0);
  });

  it("emits stale-shadow diagnostics without deleting or returning them", async () => {
    const stale = {
      id: "stale-1",
      ebookId,
      kohaPatronId: 50,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 99,
      pluginRequestId: 9,
      rowVersion: 1,
      issuedAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-07-15T00:00:00.000Z"),
      returnedAt: null,
      revokedAt: null,
      expiredAt: null,
      renewalCount: 0,
      status: IssueStatus.ACTIVE,
      ebook: requestShadow().ebook,
    };
    const { api } = createMemoryDb({ issues: [stale] });
    const loans = await syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [],
        pagination: { page: 1, per_page: 100, total: 0, total_pages: 0 },
      }]).client,
      db: api,
      now,
    });
    expect(loans).toEqual([]);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).toContain("plugin_shadow_absent_upstream");
    expect(api.ebookIssue.create).not.toHaveBeenCalled();
  });

  it("maps all five statuses and lifecycle timestamps", async () => {
    const statuses = ["ACTIVE", "RENEWAL_PENDING", "RETURNED", "EXPIRED", "REVOKED"] as const;
    for (const [index, status] of statuses.entries()) {
      const requestId = `3e5e9b3c-6e6d-4219-ab4c-71a316c663b${index}`;
      const loan = upstream({
        loan_id: index + 10,
        request_id: index + 10,
        portal_request_id: requestId,
        status,
        returned_at: status === "RETURNED" ? "2026-07-25T01:00:00.000Z" : null,
        expired_at: status === "EXPIRED" ? "2026-07-25T02:00:00.000Z" : null,
        revoked_at: status === "REVOKED" ? "2026-07-25T03:00:00.000Z" : null,
        renewal_count: status === "RENEWAL_PENDING" ? 2 : 0,
      });
      const { api, issues, requests } = createMemoryDb({ request: null });
      requests.set(requestId, requestShadow({ id: requestId }));
      await syncAuthoritativeLoansForPatron(patron, {
        client: clientFor([{
          loans: [loan],
          pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
        }]).client,
        db: api,
        now,
      });
      expect(issues[0].status).toBe(status);
      expect(issues[0].renewalCount).toBe(loan.renewal_count);
      expect(issues[0].returnedAt?.toISOString() ?? null).toBe(loan.returned_at);
      expect(issues[0].expiredAt?.toISOString() ?? null).toBe(loan.expired_at);
      expect(issues[0].revokedAt?.toISOString() ?? null).toBe(loan.revoked_at);
    }
  });

  it("keeps synchronized ACTIVE plugin shadows unreadable", async () => {
    const { api, issues } = createMemoryDb();
    await syncAuthoritativeLoansForPatron(patron, {
      client: clientFor([{
        loans: [upstream()],
        pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
      }]).client,
      db: api,
      now,
    });
    await expect(authorizeLoanAccess({
      loanId: issues[0].id,
      patronId: 50,
      repository: {
        findIssue: async () => ({
          ...issues[0],
          ebook: requestShadow().ebook,
          readingProgress: null,
        }),
        listPatronIssues: async () => [],
        expireIssue: async () => null,
        returnActiveIssue: async () => null,
      },
    })).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED" });
  });
});
