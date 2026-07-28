import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import { returnAuthoritativePatronLoan } from "./authoritativePatronReturnService.js";
import { returnLoan, type LoanRecord, type LoanRepository } from "./loanLifecycleService.js";

const portalRequestId = "3e5e9b3c-6e6d-4219-ab4c-71a316c663b1";
const localLoanId = "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ebookId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const historicalLoanId = "cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const now = new Date("2026-07-26T12:00:00.000Z");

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

function shadow(overrides: Record<string, unknown> = {}) {
  return {
    id: localLoanId,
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
    readingProgress: null,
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
  request?: Record<string, unknown> | null;
  issues?: any[];
  sessions?: any[];
} = {}) {
  const requests = new Map<string, any>();
  if (seed.request !== null) {
    const row = seed.request ?? {
      id: portalRequestId,
      kohaPatronId: 50,
      ebookId,
      issueId: localLoanId,
    };
    requests.set(String(row.id), row);
  }
  const issues = [...(seed.issues ?? [shadow()])];
  const sessions = [...(seed.sessions ?? [{ id: "sess-1", issueId: localLoanId, revokedAt: null }])];

  const api = {
    ebookAccessRequest: {
      findFirst: vi.fn(async ({ where }: { where: any }) => {
        for (const row of requests.values()) {
          if (where.issueId !== undefined && row.issueId !== where.issueId) continue;
          if (where.kohaPatronId !== undefined && row.kohaPatronId !== where.kohaPatronId) continue;
          if (where.ebookId !== undefined && row.ebookId !== where.ebookId) continue;
          return row;
        }
        return null;
      }),
    },
    ebookIssue: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = issues.find((item) => item.id === where.id);
        return row ? { ...row, ebook: row.ebook, readingProgress: row.readingProgress ?? null } : null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: any }) => {
        const index = issues.findIndex((item) => item.id === where.id);
        if (index < 0) throw new Error("missing");
        issues[index] = { ...issues[index], ...data };
        return issues[index];
      }),
    },
    readerSession: {
      updateMany: vi.fn(async ({ where, data }: { where: any; data: any }) => {
        let count = 0;
        for (const session of sessions) {
          if (session.issueId !== where.issueId) continue;
          if (where.revokedAt === null && session.revokedAt !== null) continue;
          Object.assign(session, data);
          count += 1;
        }
        return { count };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: typeof api) => Promise<unknown>) => fn(api)),
  };
  return { api: api as any, issues, sessions, requests };
}

function listClient(loans: KohaDigitalLoan[]) {
  return {
    listPatronDigitalLoans: vi.fn(async () => ({
      ok: true as const,
      httpStatus: 200 as const,
      response: {
        loans,
        pagination: { page: 1, per_page: 100, total: loans.length, total_pages: loans.length ? 1 : 0 },
      },
    })),
    returnLoan: vi.fn(),
  };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("authoritative patron return service", () => {
  it("denies KOHA_PLUGIN return when the returns flag is false", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream()]);
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: false, now },
    })).rejects.toMatchObject({
      code: "LOAN_ACCESS_DENIED",
      status: 403,
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED",
    });
    expect(client.returnLoan).not.toHaveBeenCalled();
    expect(db.issues[0].status).toBe(IssueStatus.ACTIVE);
  });

  it("uses the trusted session patron and never requires browser plugin ids", async () => {
    const db = createMemoryDb();
    const returned = upstream({
      status: "RETURNED",
      returned_at: "2026-07-26T12:00:00.000Z",
      row_version: 2,
    });
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      response: { loan: returned, idempotent_replay: false, correlation_id: "85081fac-0e50-48b1-ba96-fe2871974ae2" },
    });
    const result = await returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    });
    expect(client.returnLoan).toHaveBeenCalledWith(expect.objectContaining({
      loanId: 1,
      patronId: 50,
      portalRequestId,
      expectedRowVersion: 1,
    }));
    expect(result.normalized).toMatchObject({
      loan_id: localLoanId,
      status: "returned",
      can_read: false,
      can_return: false,
    });
    expect(JSON.stringify(result.normalized)).not.toMatch(/pluginLoanId|pluginRequestId|rowVersion|authority|portal_request_id|kohaPatronId/i);
    expect(db.issues[0]).toMatchObject({
      status: IssueStatus.RETURNED,
      rowVersion: 2,
      returnedAt: new Date("2026-07-26T12:00:00.000Z"),
      pluginLoanId: 1,
      pluginRequestId: 7,
      issuedAt: new Date("2026-07-24T17:27:14.000Z"),
      expiresAt: new Date("2026-08-07T17:27:14.000Z"),
      renewalCount: 0,
    });
    expect(db.sessions[0].revokedAt).toBeInstanceOf(Date);
  });

  it("denies the wrong issue owner", async () => {
    const db = createMemoryDb({ issues: [shadow({ kohaPatronId: 99 })] });
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client: listClient([upstream()]), db: db.api, pluginReturnsEnabled: true, now },
    })).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });

  it("fails closed on wrong portal_request_id / plugin request / biblio correlation", async () => {
    const cases = [
      [upstream({ portal_request_id: "11111111-1111-4111-8111-111111111111" }), "portal"],
      [upstream({ request_id: 99 }), "request"],
      [upstream({ biblio_id: 99 }), "biblio"],
      [upstream({ patron_id: 99 }), "patron"],
    ] as const;
    for (const [loan] of cases) {
      const db = createMemoryDb();
      await expect(returnAuthoritativePatronLoan({
        patron,
        localLoanId,
        dependencies: { client: listClient([loan]), db: db.api, pluginReturnsEnabled: true, now },
      })).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED" });
      expect(db.issues[0].status).toBe(IssueStatus.ACTIVE);
    }
  });

  it("fails when the request issue link is missing", async () => {
    const db = createMemoryDb({ request: { id: portalRequestId, kohaPatronId: 50, ebookId, issueId: null } });
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client: listClient([upstream()]), db: db.api, pluginReturnsEnabled: true, now },
    })).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED" });
  });

  it("synchronizes an already RETURNED authoritative loan idempotently without calling return", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream({
      status: "RETURNED",
      returned_at: "2026-07-26T11:00:00.000Z",
      row_version: 2,
    })]);
    const result = await returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    });
    expect(client.returnLoan).not.toHaveBeenCalled();
    expect(result.idempotentReplay).toBe(true);
    expect(result.normalized.status).toBe("returned");
    expect(db.issues[0].returnedAt).toEqual(new Date("2026-07-26T11:00:00.000Z"));
  });

  it("treats VERSION_CONFLICT as a safe conflict without local RETURNED update", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: false,
      httpStatus: 409,
      code: "VERSION_CONFLICT",
      message: "Conflict",
      retryable: false,
    });
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    })).rejects.toMatchObject({ status: 409, code: "LOAN_ACCESS_DENIED" });
    expect(db.issues[0].status).toBe(IssueStatus.ACTIVE);
  });

  it("reconciles ambiguous NETWORK_ERROR when canonical state is RETURNED", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: false,
      httpStatus: null,
      code: "NETWORK_ERROR",
      message: "unavailable",
      retryable: true,
    });
    client.listPatronDigitalLoans
      .mockResolvedValueOnce({
        ok: true,
        httpStatus: 200,
        response: { loans: [upstream()], pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 } },
      })
      .mockResolvedValueOnce({
        ok: true,
        httpStatus: 200,
        response: {
          loans: [upstream({
            status: "RETURNED",
            returned_at: "2026-07-26T12:00:00.000Z",
            row_version: 2,
          })],
          pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
        },
      });
    const result = await returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    });
    expect(result.normalized.status).toBe("returned");
    expect(db.issues[0].rowVersion).toBe(2);
  });

  it("returns a retryable failure when ambiguous timeout still sees ACTIVE", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: false,
      httpStatus: null,
      code: "NETWORK_ERROR",
      message: "unavailable",
      retryable: true,
    });
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    })).rejects.toMatchObject({
      code: "DIGITAL_CIRCULATION_UNAVAILABLE",
      status: 503,
    });
    expect(db.issues[0].status).toBe(IssueStatus.ACTIVE);
  });

  it("does not mark RETURNED after a definitive upstream failure", async () => {
    const db = createMemoryDb();
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: false,
      httpStatus: 403,
      code: "SERVICE_ACCOUNT_NOT_AUTHORIZED",
      message: "denied",
      retryable: false,
    });
    await expect(returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    })).rejects.toMatchObject({ code: "DIGITAL_CIRCULATION_UNAVAILABLE" });
    expect(db.issues[0].status).toBe(IssueStatus.ACTIVE);
    expect(db.sessions[0].revokedAt).toBeNull();
  });

  it("leaves historical loan 2 untouched while returning loan 1", async () => {
    const historical = shadow({
      id: historicalLoanId,
      pluginLoanId: 2,
      pluginRequestId: 8,
      status: IssueStatus.ACTIVE,
    });
    const db = createMemoryDb({ issues: [shadow(), historical] });
    const client = listClient([upstream()]);
    client.returnLoan.mockResolvedValue({
      ok: true,
      httpStatus: 200,
      response: {
        loan: upstream({
          status: "RETURNED",
          returned_at: "2026-07-26T12:00:00.000Z",
          row_version: 2,
        }),
        idempotent_replay: false,
        correlation_id: "85081fac-0e50-48b1-ba96-fe2871974ae2",
      },
    });
    await returnAuthoritativePatronLoan({
      patron,
      localLoanId,
      dependencies: { client, db: db.api, pluginReturnsEnabled: true, now },
    });
    expect(db.issues.find((row) => row.id === historicalLoanId)?.status).toBe(IssueStatus.ACTIVE);
    expect(db.issues.find((row) => row.id === localLoanId)?.status).toBe(IssueStatus.RETURNED);
  });

  it("keeps LOCAL returnLoan on the existing local path", async () => {
    const local: LoanRecord = {
      id: "local-1",
      ebookId,
      kohaPatronId: 50,
      issuedAt: new Date("2026-07-10T12:00:00.000Z"),
      expiresAt: new Date("2026-08-20T12:00:00.000Z"),
      returnedAt: null,
      revokedAt: null,
      status: IssueStatus.ACTIVE,
      authority: IssueAuthority.LOCAL,
      ebook: {
        id: ebookId,
        kohaBiblioId: 1,
        titleCache: "Local",
        authorCache: "Author",
        status: EbookStatus.ACTIVE,
        downloadAllowed: false,
      },
    };
    const rows = new Map([[local.id, local]]);
    const repository: LoanRepository = {
      findIssue: async (id) => rows.get(id) ?? null,
      listPatronIssues: async () => [...rows.values()],
      expireIssue: async () => null,
      returnActiveIssue: async (id, at) => {
        const current = rows.get(id)!;
        const next = { ...current, status: IssueStatus.RETURNED, returnedAt: at };
        rows.set(id, next);
        return next;
      },
    };
    const authoritativeReturn = vi.fn();
    const result = await returnLoan({
      loanId: "local-1",
      patronId: 50,
      now,
      repository,
      pluginReturnsEnabled: true,
      authoritativeReturn,
    });
    expect(authoritativeReturn).not.toHaveBeenCalled();
    expect(result.normalized).toMatchObject({ status: "returned", can_return: false, can_read: false });
  });

  it("returnLoan still denies KOHA_PLUGIN when the flag is false", async () => {
    const plugin = shadow() as unknown as LoanRecord;
    const repository: LoanRepository = {
      findIssue: async () => plugin,
      listPatronIssues: async () => [plugin],
      expireIssue: async () => null,
      returnActiveIssue: async () => {
        throw new Error("must not locally return plugin shadow");
      },
    };
    await expect(returnLoan({
      loanId: localLoanId,
      patronId: 50,
      now,
      repository,
      pluginReturnsEnabled: false,
    })).rejects.toMatchObject({
      code: "LOAN_ACCESS_DENIED",
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED",
    });
  });
});
