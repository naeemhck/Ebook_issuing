import { describe, expect, it, vi } from "vitest";
import { EbookStatus, IssueAuthority, IssueStatus } from "@prisma/client";
import type { KohaDigitalLoan, SafePatronUser } from "../koha/kohaTypes.js";
import {
  assertVerifiedAuthoritativeEntitlement,
  authoritativeLoanDisplayEligible,
  verifyAuthoritativeReaderEntitlement,
} from "./authoritativeReaderEntitlement.js";
import { authorizeLoanAccess, type LoanRecord, type LoanRepository } from "./loanLifecycleService.js";

const portalRequestId = "74df64b8-a572-4abf-b304-1437bba38dc4";
const ebookId = "5aa22f80-76e3-4cdc-89fa-643bae134bac";
const localLoanId = "64a68be4-cfe4-41bd-8f10-6b129330953a";
const now = new Date("2026-07-25T12:00:00.000Z");

const patron: SafePatronUser = {
  role: "PATRON",
  kohaPatronId: "52",
  cardnumber: "patron52",
  firstname: "Controlled",
  surname: "Patron",
  categoryCode: "ST",
  branchCode: "MAIN",
  department: "Computing",
  email: "patron52@example.test",
};

function upstream(overrides: Partial<KohaDigitalLoan> = {}): KohaDigitalLoan {
  return {
    loan_id: 2,
    request_id: 8,
    portal_request_id: portalRequestId,
    patron_id: 52,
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

function localShadow(overrides: Record<string, unknown> = {}) {
  return {
    id: localLoanId,
    ebookId,
    kohaPatronId: 52,
    issuedAt: new Date("2026-07-24T17:27:14.000Z"),
    expiresAt: new Date("2026-08-07T17:27:14.000Z"),
    returnedAt: null,
    revokedAt: null,
    expiredAt: null,
    renewalCount: 0,
    status: IssueStatus.ACTIVE,
    authority: IssueAuthority.KOHA_PLUGIN,
    pluginLoanId: 2,
    pluginRequestId: 8,
    rowVersion: 1,
    ebook: {
      id: ebookId,
      kohaBiblioId: 1,
      titleCache: "Controlled Title",
      authorCache: "Author",
      status: EbookStatus.ACTIVE,
      downloadAllowed: false,
    },
    readingProgress: null,
    ...overrides,
  };
}

function createDb(seed: { issue?: ReturnType<typeof localShadow>; requestId?: string | null } = {}) {
  const issue = seed.issue ?? localShadow();
  const requestId = seed.requestId === null ? null : (seed.requestId ?? portalRequestId);
  const sessions: Array<{ issueId: string; revokedAt: Date | null }> = [
    { issueId: issue.id, revokedAt: null },
  ];
  return {
    sessions,
    ebookIssue: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === issue.id ? { ...issue, ebook: issue.ebook, readingProgress: null } : null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(issue, data);
        return issue;
      }),
    },
    ebookAccessRequest: {
      findFirst: vi.fn(async ({ where }: { where: { issueId?: string } }) => {
        if (!requestId) return null;
        if (where.issueId && where.issueId !== issue.id) return null;
        return {
          id: requestId,
          issueId: issue.id,
          kohaPatronId: issue.kohaPatronId,
          ebookId: issue.ebookId,
        };
      }),
    },
    readerSession: {
      updateMany: vi.fn(async ({ where, data }: { where: { issueId: string }; data: { revokedAt: Date } }) => {
        for (const session of sessions) {
          if (session.issueId === where.issueId && session.revokedAt == null) session.revokedAt = data.revokedAt;
        }
        return { count: 1 };
      }),
    },
  };
}

function clientFor(loans: KohaDigitalLoan[] | (() => Promise<any>)) {
  return {
    listPatronDigitalLoans: vi.fn(async () => {
      if (typeof loans === "function") return loans();
      return {
        ok: true as const,
        httpStatus: 200,
        response: {
          loans,
          pagination: { page: 1, per_page: 100, total: loans.length, total_pages: loans.length ? 1 : 0 },
        },
      };
    }),
  };
}

describe("Phase 4A authoritative reader entitlement", () => {
  it("creates opaque proof only through the entitlement service", async () => {
    const db = createDb();
    const proof = await verifyAuthoritativeReaderEntitlement({
      patron,
      localLoanId,
      dependencies: {
        client: clientFor([upstream()]),
        validateMapping: async () => true,
        db: db as any,
        now,
      },
    });
    expect(proof.localLoanId).toBe(localLoanId);
    expect(proof.patronId).toBe(52);
    expect(proof.ebookId).toBe(ebookId);
    // Internal proof may carry server-only pluginLoanId; it must never enter browser DTOs/JWTs.
    expect(Object.getOwnPropertyDescriptor(proof, "localLoanId")?.writable).toBe(false);

    expect(() =>
      assertVerifiedAuthoritativeEntitlement(
        { localLoanId, patronId: 52, ebookId, pluginLoanId: 2, authoritativeRowVersion: 1, verifiedAt: 1, dueAtMs: 1 },
        { localLoanId, patronId: 52, ebookId },
      ),
    ).toThrow(/access/i);

    expect(() =>
      assertVerifiedAuthoritativeEntitlement(proof, { localLoanId: "other", patronId: 52 }),
    ).toThrow(/access/i);
    expect(() =>
      assertVerifiedAuthoritativeEntitlement(proof, { localLoanId, patronId: 99 }),
    ).toThrow(/access/i);
    expect(() =>
      assertVerifiedAuthoritativeEntitlement(proof, { localLoanId, patronId: 52, ebookId: "other-ebook" }),
    ).toThrow(/access/i);
  });

  it("requires exact loan/request/patron/biblio/portal_request matches", async () => {
    const cases: Array<[string, KohaDigitalLoan]> = [
      ["missing", upstream({ loan_id: 999 })],
      ["request", upstream({ request_id: 99 })],
      ["patron", upstream({ patron_id: 99 })],
      ["biblio", upstream({ biblio_id: 99 })],
      ["portal", upstream({ portal_request_id: "11111111-1111-4111-8111-111111111111" })],
    ];
    for (const [, loan] of cases) {
      await expect(
        verifyAuthoritativeReaderEntitlement({
          patron,
          localLoanId,
          dependencies: {
            client: clientFor([loan]),
            validateMapping: async () => true,
            db: createDb() as any,
            now,
          },
        }),
      ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
    }
  });

  it("rejects duplicate authoritative loan_id rows", async () => {
    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor([upstream(), upstream()]),
          validateMapping: async () => true,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });

  it("handles row_version equal, increase, and regression", async () => {
    const equal = await verifyAuthoritativeReaderEntitlement({
      patron,
      localLoanId,
      dependencies: {
        client: clientFor([upstream({ row_version: 1 })]),
        validateMapping: async () => true,
        db: createDb() as any,
        now,
      },
    });
    expect(equal.authoritativeRowVersion).toBe(1);

    const db = createDb({ issue: localShadow({ rowVersion: 1 }) });
    const increased = await verifyAuthoritativeReaderEntitlement({
      patron,
      localLoanId,
      dependencies: {
        client: clientFor([upstream({ row_version: 2, renewal_count: 1 })]),
        validateMapping: async () => true,
        db: db as any,
        now,
      },
    });
    expect(increased.authoritativeRowVersion).toBe(2);
    expect(db.ebookIssue.update).toHaveBeenCalled();

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor([upstream({ row_version: 0 })]),
          validateMapping: async () => true,
          db: createDb({ issue: localShadow({ rowVersion: 2 }) }) as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });

  it("denies non-ACTIVE and contradictory lifecycle states", async () => {
    for (const status of ["RENEWAL_PENDING", "RETURNED", "EXPIRED", "REVOKED"] as const) {
      expect(authoritativeLoanDisplayEligible(upstream({ status }), now)).toBe(false);
      await expect(
        verifyAuthoritativeReaderEntitlement({
          patron,
          localLoanId,
          dependencies: {
            client: clientFor([upstream({
              status,
              returned_at: status === "RETURNED" ? "2026-07-25T10:00:00.000Z" : null,
              expired_at: status === "EXPIRED" ? "2026-07-25T10:00:00.000Z" : null,
              revoked_at: status === "REVOKED" ? "2026-07-25T10:00:00.000Z" : null,
            })]),
            validateMapping: async () => true,
            db: createDb({
              issue: localShadow({
                status: status as IssueStatus,
                returnedAt: status === "RETURNED" ? new Date("2026-07-25T10:00:00.000Z") : null,
                expiredAt: status === "EXPIRED" ? new Date("2026-07-25T10:00:00.000Z") : null,
                revokedAt: status === "REVOKED" ? new Date("2026-07-25T10:00:00.000Z") : null,
              }),
            }) as any,
            now,
          },
        }),
      ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
    }

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor([upstream({ due_at: "2026-07-25T11:00:00.000Z" })]),
          validateMapping: async () => true,
          db: createDb({
            issue: localShadow({ expiresAt: new Date("2026-07-25T11:00:00.000Z") }),
          }) as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor([upstream({ returned_at: "2026-07-25T10:00:00.000Z" })]),
          validateMapping: async () => true,
          db: createDb({
            issue: localShadow({ returnedAt: new Date("2026-07-25T10:00:00.000Z") }),
          }) as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });

  it("requires mapping validation and fails closed on upstream errors", async () => {
    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor([upstream()]),
          validateMapping: async () => false,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "ISSUE_INVALID", status: 409, reason: "INVALID_MAPPING" });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor(async () => ({
            ok: false,
            httpStatus: 503,
            code: "DIGITAL_CIRCULATION_UNAVAILABLE",
            message: "down",
            retryable: true,
          })),
          validateMapping: async () => true,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "DIGITAL_CIRCULATION_UNAVAILABLE", status: 503 });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor(async () => ({
            ok: false,
            httpStatus: 401,
            code: "AUTHENTICATION_REQUIRED",
            message: "auth",
            retryable: false,
          })),
          validateMapping: async () => true,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "DIGITAL_CIRCULATION_UNAVAILABLE", status: 503 });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron,
        localLoanId,
        dependencies: {
          client: clientFor(async () => ({
            ok: false,
            httpStatus: 403,
            code: "SERVICE_ACCOUNT_NOT_AUTHORIZED",
            message: "forbidden",
            retryable: false,
          })),
          validateMapping: async () => true,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "DIGITAL_CIRCULATION_UNAVAILABLE", status: 503 });
  });

  it("does not trust browser-shaped patron or plugin identities", async () => {
    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron: { ...patron, kohaPatronId: "999" },
        localLoanId,
        dependencies: {
          client: clientFor([upstream()]),
          validateMapping: async () => true,
          db: createDb() as any,
          now,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });

  it("authorizeLoanAccess still denies plugin when flag false and requires sealed proof when true", async () => {
    const loan = localShadow() as unknown as LoanRecord;
    const repository: LoanRepository = {
      findIssue: async id => (id === loan.id ? loan : null),
      listPatronIssues: async () => [loan],
      expireIssue: async () => null,
      returnActiveIssue: async () => null,
    };

    await expect(
      authorizeLoanAccess({
        loanId: loan.id,
        patronId: 52,
        ebookId,
        now,
        validateMapping: async () => true,
        repository,
        pluginReaderEnabled: false,
      }),
    ).rejects.toMatchObject({
      code: "LOAN_ACCESS_DENIED",
      status: 403,
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED",
    });

    await expect(
      authorizeLoanAccess({
        loanId: loan.id,
        patronId: 52,
        ebookId,
        now,
        validateMapping: async () => true,
        repository,
        pluginReaderEnabled: true,
        verifiedEntitlement: {
          localLoanId,
          patronId: 52,
          ebookId,
          pluginLoanId: 2,
          authoritativeRowVersion: 1,
        } as any,
        assertVerifiedEntitlement: assertVerifiedAuthoritativeEntitlement,
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });

    const proof = await verifyAuthoritativeReaderEntitlement({
      patron,
      localLoanId,
      dependencies: {
        client: clientFor([upstream()]),
        validateMapping: async () => true,
        db: createDb() as any,
        now,
      },
    });
    await expect(
      authorizeLoanAccess({
        loanId: loan.id,
        patronId: 52,
        ebookId,
        now,
        validateMapping: async () => true,
        repository,
        pluginReaderEnabled: true,
        verifiedEntitlement: proof,
        assertVerifiedEntitlement: assertVerifiedAuthoritativeEntitlement,
      }),
    ).resolves.toMatchObject({ allowed: true, reason: "ACTIVE" });
  });

  it("accepts controlled loan 3 naive timestamps after request-shadow linkage", async () => {
    const controlledPortal = "ca7c52bd-a4b4-445d-8763-f7d6d661831c";
    const controlledEbook = "fb0bdf96-16fb-4fdc-a16d-25d78c956aed";
    const controlledLoan = "75f0ef7b-dec3-4dc2-a1aa-268e6e0cdb5e";
    const controlledPatron: SafePatronUser = { ...patron, kohaPatronId: "57" };
    const controlledNow = new Date("2026-07-26T14:00:00.000Z");
    const controlledUpstreamLoan = upstream({
      loan_id: 3,
      request_id: 9,
      portal_request_id: controlledPortal,
      patron_id: 57,
      biblio_id: 3,
      started_at: "2026-07-26 09:24:48",
      due_at: "2026-08-09 09:24:48",
      created_at: "2026-07-26 09:24:48",
      updated_at: "2026-07-26 09:24:48",
    });
    const issue = localShadow({
      id: controlledLoan,
      ebookId: controlledEbook,
      kohaPatronId: 57,
      pluginLoanId: 3,
      pluginRequestId: 9,
      issuedAt: new Date("2026-07-26T09:24:48.000Z"),
      expiresAt: new Date("2026-08-09T09:24:48.000Z"),
      ebook: {
        id: controlledEbook,
        kohaBiblioId: 3,
        titleCache: "Phase 4A Controlled Reader Test Document",
        authorCache: "Author",
        status: EbookStatus.ACTIVE,
        downloadAllowed: false,
      },
    });
    expect(authoritativeLoanDisplayEligible(controlledUpstreamLoan, controlledNow)).toBe(true);

    const proof = await verifyAuthoritativeReaderEntitlement({
      patron: controlledPatron,
      localLoanId: controlledLoan,
      dependencies: {
        client: clientFor([controlledUpstreamLoan]),
        validateMapping: async () => true,
        db: {
          ...createDb({ issue, requestId: controlledPortal }),
          ebookAccessRequest: {
            findFirst: vi.fn(async ({ where }: { where: { issueId?: string } }) => {
              if (where.issueId !== controlledLoan) return null;
              return {
                id: controlledPortal,
                issueId: controlledLoan,
                kohaPatronId: 57,
                ebookId: controlledEbook,
              };
            }),
          },
        } as any,
        now: controlledNow,
      },
    });
    expect(proof.localLoanId).toBe(controlledLoan);
    expect(proof.pluginLoanId).toBe(3);

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron: controlledPatron,
        localLoanId: controlledLoan,
        dependencies: {
          client: clientFor([controlledUpstreamLoan]),
          validateMapping: async () => true,
          db: createDb({ issue, requestId: null }) as any,
          now: controlledNow,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron: controlledPatron,
        localLoanId: controlledLoan,
        dependencies: {
          client: clientFor([controlledUpstreamLoan]),
          validateMapping: async () => true,
          db: createDb({ issue, requestId: controlledPortal }) as any,
          now: new Date("2026-07-26T09:00:00.000Z"),
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });

    await expect(
      verifyAuthoritativeReaderEntitlement({
        patron: controlledPatron,
        localLoanId: controlledLoan,
        dependencies: {
          client: clientFor([{ ...controlledUpstreamLoan, started_at: "not-a-date" }]),
          validateMapping: async () => true,
          db: createDb({ issue, requestId: controlledPortal }) as any,
          now: controlledNow,
        },
      }),
    ).rejects.toMatchObject({ code: "LOAN_ACCESS_DENIED", status: 403 });
  });
});
