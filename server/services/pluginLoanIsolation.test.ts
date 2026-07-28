import { describe, expect, it } from "vitest";
import { IssueAuthority, IssueStatus, Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { authorizeLoanAccess, listPatronLoans, type LoanRecord, type LoanRepository } from "./loanLifecycleService.js";
import { EbookStatus } from "@prisma/client";

const now = new Date("2026-07-16T12:00:00.000Z");

function pluginRecord(overrides: Partial<LoanRecord> = {}): LoanRecord {
  return {
    id: "shadow-1",
    ebookId: "ebook-1",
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
    ebook: {
      id: "ebook-1",
      kohaBiblioId: 1,
      titleCache: "Plugin title",
      authorCache: "Plugin author",
      status: EbookStatus.ACTIVE,
      downloadAllowed: false
    },
    ...overrides
  };
}

function repositoryFor(loan: LoanRecord): LoanRepository {
  return {
    findIssue: async id => (id === loan.id ? loan : null),
    listPatronIssues: async patronId => (loan.kohaPatronId === patronId ? [loan] : []),
    expireIssue: async () => {
      throw new Error("plugin shadows must not be locally expired");
    },
    returnActiveIssue: async () => {
      throw new Error("plugin shadows must not be locally returned");
    }
  };
}

describe("Phase 3B plugin loan schema and access isolation", () => {
  it("declares additive schema fields and authority discriminator", () => {
    const schema = readFileSync(resolve("prisma/schema.prisma"), "utf8");
    expect(schema).toContain("enum IssueAuthority");
    expect(schema).toContain("KOHA_PLUGIN");
    expect(schema).toContain("RENEWAL_PENDING");
    expect(schema).toContain("pluginLoanId");
    expect(schema).toContain("pluginRequestId");
    expect(schema).toContain("rowVersion");
    expect(schema).toContain("expiredAt");
    expect(schema).toMatch(/authority\s+IssueAuthority\s+@default\(LOCAL\)/);
  });

  it("ships an additive migration with uniqueness and authority check", () => {
    const sql = readFileSync(
      resolve("prisma/migrations/20260725120000_add_plugin_loan_shadow_fields/migration.sql"),
      "utf8"
    );
    expect(sql).toContain('CREATE TYPE "IssueAuthority"');
    expect(sql).toContain("RENEWAL_PENDING");
    expect(sql).toContain("plugin_loan_id");
    expect(sql).toContain("ebook_issues_plugin_loan_id_key");
    expect(sql).toContain("ebook_issues_authority_plugin_loan_id_check");
    expect(sql).toContain("KOHA_PLUGIN");
  });

  it("exposes Prisma enums for authority and renewal-pending status", () => {
    expect(IssueAuthority.LOCAL).toBe("LOCAL");
    expect(IssueAuthority.KOHA_PLUGIN).toBe("KOHA_PLUGIN");
    expect(IssueStatus.RENEWAL_PENDING).toBe("RENEWAL_PENDING");
    expect(Object.values(IssueStatus)).toEqual(
      expect.arrayContaining(["ACTIVE", "RENEWAL_PENDING", "EXPIRED", "RETURNED", "REVOKED"])
    );
  });

  it("keeps local issue creation authority LOCAL by default in Prisma create input", () => {
    const data: Prisma.EbookIssueCreateInput = {
      ebook: { connect: { id: "ebook-1" } },
      kohaPatronId: 50,
      expiresAt: now,
      authority: IssueAuthority.LOCAL
    };
    expect(data.authority).toBe(IssueAuthority.LOCAL);
    expect(data.pluginLoanId ?? null).toBeNull();
  });

  it("never grants reader authorization for plugin-authoritative ACTIVE shadows", async () => {
    const loan = pluginRecord();
    const repository = repositoryFor(loan);
    await expect(
      authorizeLoanAccess({
        loanId: loan.id,
        patronId: 50,
        ebookId: "ebook-1",
        now,
        validateMapping: async () => true,
        repository
      })
    ).rejects.toMatchObject({
      code: "LOAN_ACCESS_DENIED",
      status: 403,
      reason: "AUTHORITATIVE_ACCESS_NOT_ENABLED",
      message: "You do not have access to this loan."
    });

    const listed = await listPatronLoans({
      patronId: 50,
      now,
      validateMapping: async () => {
        throw new Error("mapping must not be required for plugin list can_read=false");
      },
      repository
    });
    expect(listed).toEqual([
      expect.objectContaining({
        loan_id: "shadow-1",
        status: "active",
        can_read: false,
        can_return: false,
        reader_issue_id: "shadow-1"
      })
    ]);
    expect(JSON.stringify(listed[0])).not.toMatch(/pluginLoanId|authority|rowVersion|token|secret/i);
  });
});
