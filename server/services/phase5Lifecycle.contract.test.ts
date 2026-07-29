import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { startAuthoritativeLoanExpiryJob } from "../jobs/expireAuthoritativeLoans.js";
import { renewAuthoritativePatronLoan } from "./authoritativePatronRenewalService.js";
import { normalizedLoan, type LoanRecord } from "./loanLifecycleService.js";

const source = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

describe("Phase 5 authoritative lifecycle contracts", () => {
  it("fails closed before persistence or upstream access when renewal is disabled", async () => {
    const client = {
      listPatronDigitalLoans: vi.fn(),
      renewLoan: vi.fn(),
    };
    await expect(renewAuthoritativePatronLoan({
      localLoanId: "local-loan",
      patron: {
        role: "PATRON",
        kohaPatronId: "52",
        cardnumber: "phase5-test",
        firstname: "Phase",
        surname: "Five",
        categoryCode: "TEST",
        branchCode: "MAIN",
        department: "Testing",
        email: "phase5@example.test",
      },
      dependencies: {
        client: client as never,
        pluginRenewalsEnabled: false,
      },
    })).rejects.toMatchObject({ code: "RENEWALS_DISABLED", status: 409 });
    expect(client.listPatronDigitalLoans).not.toHaveBeenCalled();
    expect(client.renewLoan).not.toHaveBeenCalled();
  });

  it("keeps browser renewal input empty and derives identities server-side", () => {
    const server = source("../../server.ts");
    const renewal = source("./authoritativePatronRenewalService.ts");
    expect(server).toContain('app.post("/api/loans/:loanId/renew"');
    expect(server).toContain("patronLoanReturnBody.parse(q.body)");
    expect(renewal).toContain("local.pluginLoanId");
    expect(renewal).toContain("local.pluginRequestId");
    expect(renewal).toContain("request.id");
    expect(renewal).not.toMatch(/input\.(?:patronId|pluginLoanId|pluginRequestId|biblioId|rowVersion)/);
  });

  it("computes can_renew only from both flags, capability, ACTIVE due date, and policy", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const loan = {
      id: "shadow",
      ebookId: "ebook",
      kohaPatronId: 1,
      issuedAt: new Date("2025-12-01T00:00:00Z"),
      expiresAt: new Date("2026-02-01T00:00:00Z"),
      returnedAt: null,
      revokedAt: null,
      expiredAt: null,
      renewalCount: 1,
      status: "ACTIVE",
      authority: "KOHA_PLUGIN",
      pluginLoanId: 7,
      pluginRequestId: 8,
      rowVersion: 2,
      readingProgress: null,
      ebook: { id: "ebook", kohaBiblioId: 3, titleCache: "Title", authorCache: "Author", status: "ACTIVE", downloadAllowed: false },
    } as unknown as LoanRecord;
    expect(normalizedLoan(loan, "active", now, {
      pluginRenewalsEnabled: true,
      pluginRenewalCapabilityEnabled: true,
      maximumRenewals: 2,
    })).toMatchObject({ can_renew: true, renewal_count: 1, remaining_renewals: 1 });
    expect(normalizedLoan(loan, "active", now, {
      pluginRenewalsEnabled: false,
      pluginRenewalCapabilityEnabled: true,
      maximumRenewals: 2,
    }).can_renew).toBe(false);
  });

  it("does not expose plugin identities in BrowserLoan", () => {
    const lifecycle = source("./loanLifecycleService.ts");
    const dto = lifecycle.slice(lifecycle.indexOf("export type BrowserLoan"), lifecycle.indexOf("export type MappingValidator"));
    expect(dto).not.toMatch(/pluginLoanId|pluginRequestId|portalRequestId|serviceActor/);
  });

  it("expiry job is disabled without a timer or upstream call", async () => {
    const client = {
      getLifecycleCapabilities: vi.fn(),
      expireDigitalLoans: vi.fn(),
    };
    const job = startAuthoritativeLoanExpiryJob({ enabled: false, intervalMs: 1000, client });
    await job.runOnce();
    expect(client.getLifecycleCapabilities).not.toHaveBeenCalled();
    expect(job.state).toMatchObject({ enabled: false, running: false, lastRun: null });
    job.stop();
  });

  it("expiry job skips when the plugin capability is disabled and prevents overlap", async () => {
    type LifecycleCapabilities = {
      renewalsEnabled: boolean;
      automaticExpiryEnabled: boolean;
      renewalDays: number;
      maximumRenewals: number;
      expiryBatchSize: number;
    };
    let resolveCapability!: (value: LifecycleCapabilities) => void;
    const capability = new Promise<LifecycleCapabilities>(resolve => { resolveCapability = resolve; });
    const client = {
      getLifecycleCapabilities: vi.fn(() => capability),
      expireDigitalLoans: vi.fn(async (_correlationId: string) => ({
        ok: false as const,
        httpStatus: 409,
        code: "EXPIRY_NOT_PERMITTED",
        message: "Expiry is unavailable.",
        retryable: false,
      })),
    };
    const job = startAuthoritativeLoanExpiryJob({ enabled: true, intervalMs: 60_000, client, runImmediately: false });
    const first = job.runOnce();
    const second = job.runOnce();
    resolveCapability({ renewalsEnabled: false, automaticExpiryEnabled: false, renewalDays: 14, maximumRenewals: 2, expiryBatchSize: 100 });
    await Promise.all([first, second]);
    expect(client.getLifecycleCapabilities).toHaveBeenCalledTimes(1);
    expect(client.expireDigitalLoans).not.toHaveBeenCalled();
    expect(job.state.lastRun?.outcome).toBe("SKIPPED");
    job.stop();
  });

  it("reconciles revoked/expired shadows, invalidates sessions, and preserves progress", () => {
    const sync = source("./digitalLoanSyncService.ts");
    expect(sync).toContain('item.upstream.status === "REVOKED"');
    expect(sync).toContain('item.upstream.status === "EXPIRED"');
    expect(sync).toContain("readerSessions.updateMany");
    expect(sync).not.toMatch(/readingProgress\.(?:delete|update)/);
  });

  it("My eBooks has confirmation, pending protection, updated policy display, and return preservation", () => {
    const app = source("../../src/App.tsx");
    const ui = source("../../src/components/MyEbooks.tsx");
    expect(app).toContain("window.confirm");
    expect(app).toContain("renewingLoanId");
    expect(ui).toContain("Renew eBook");
    expect(ui).toContain("Renewals used:");
    expect(ui).toContain("Return eBook");
  });

  it("keeps authoritative catalogue request reads enabled when creation is disabled", () => {
    const server = source("../../server.ts");
    const catalogue = source("./catalogueStateService.ts");
    expect(server).toContain("pluginRequestSyncEnabled:config.digitalCirculationPluginLoansEnabled");
    expect(catalogue).toContain("input.pluginRequestSyncEnabled?listAllRequests");
    expect(catalogue).not.toContain("input.pluginRequestsEnabled?listAllRequests");
  });
});
