import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type {
  KohaDigitalRequestErrorCode,
  KohaDigitalRequestOutcome,
  KohaDigitalRequestResult,
} from "../koha/kohaTypes.js";
import {
  KohaBackedEbookRequestService,
  type KohaBackedRequestCommand,
  type LocalRequestShadowRepository,
  type PortalRequestShadow,
} from "./kohaBackedEbookRequestService.js";

const command: KohaBackedRequestCommand = {
  patronId: 53,
  ebookId: "1f661d0e-0e9e-4b22-89f5-14f137c980d7",
  portalRequestId: "6ae77f0a-0d60-43f3-b1ae-d034b4912038",
  idempotencyKey: "85081fac-0e50-48b1-ba96-fe2871974ae2",
  correlationId: "23fb54fd-21dd-4b52-9834-dfe369f79d9a",
};
const duplicatePortalRequestId = "78601053-275b-4ca6-95a5-0402c851fb3b";
const biblioId = 1;

function shadow(
  portalRequestId = command.portalRequestId,
  overrides: Partial<PortalRequestShadow> = {},
): PortalRequestShadow {
  return {
    id: portalRequestId,
    kohaPatronId: command.patronId,
    ebookId: command.ebookId,
    status: "PENDING",
    requestedAt: new Date("2026-07-23T12:00:00Z"),
    patronCardnumberSnapshot: "test-card",
    patronNameSnapshot: "Test Patron",
    patronCategoryCodeSnapshot: "STUDENT",
    departmentSnapshot: "Computing",
    branchCodeSnapshot: "MAIN",
    issueId: null,
    approvedAt: null,
    approvedBy: null,
    rejectedAt: null,
    rejectedBy: null,
    rejectionReason: null,
    expiresAt: null,
    issue: null,
    ebook: {
      id: command.ebookId,
      kohaBiblioId: biblioId,
      titleCache: "Protected title",
      authorCache: "Test Author",
    },
    ...overrides,
  };
}

function pluginSuccess(
  outcome: KohaDigitalRequestOutcome = "CREATED",
  portalRequestId = command.portalRequestId,
): KohaDigitalRequestResult {
  return {
    ok: true,
    httpStatus: outcome === "CREATED" ? 201 : 200,
    outcome,
    response: {
      request: {
        request_id: 7,
        portal_request_id: portalRequestId,
        patron_id: command.patronId,
        biblio_id: biblioId,
        status: "PENDING",
        requested_at: "2026-07-23T12:00:00Z",
        row_version: 1,
      },
      idempotent_replay: outcome === "IDEMPOTENT_REPLAY",
      duplicate_pending: outcome === "DUPLICATE_PENDING",
      correlation_id: command.correlationId,
    },
  };
}

function pluginFailure(
  code: KohaDigitalRequestErrorCode,
  retryable = false,
): KohaDigitalRequestResult {
  return {
    ok: false,
    httpStatus: code === "NETWORK_ERROR" ? null : 409,
    code,
    message: "Raw upstream detail that must not escape.",
    retryable,
  };
}

function setup(options: {
  enabled?: boolean;
  pluginResult?: KohaDigitalRequestResult;
  mapping?: { ebookId: string; biblioId: number; valid: boolean } | null;
  mappingError?: unknown;
  pluginError?: unknown;
  existing?: PortalRequestShadow | null;
  createError?: unknown;
  onCreateError?: (rows: Map<string, PortalRequestShadow>) => void;
} = {}) {
  const rows = new Map<string, PortalRequestShadow>();
  if (options.existing) rows.set(options.existing.id, options.existing);
  const mappingResolve = vi.fn(async () => {
    if (options.mappingError) throw options.mappingError;
    return options.mapping === undefined
      ? { ebookId: command.ebookId, biblioId, valid: true }
      : options.mapping;
  });
  const pluginCreate = vi.fn(async () => {
    if (options.pluginError) throw options.pluginError;
    return options.pluginResult ?? pluginSuccess();
  });
  const createPending = vi.fn(async input => {
    if (options.createError) {
      options.onCreateError?.(rows);
      throw options.createError;
    }
    const value = shadow(input.portalRequestId, {
      kohaPatronId: input.patronId,
      ebookId: input.ebookId,
      requestedAt: input.requestedAt,
    });
    rows.set(value.id, value);
    return value;
  });
  const repository: LocalRequestShadowRepository = {
    findByPortalRequestId: vi.fn(async id => rows.get(id) ?? null),
    findPendingByPatronAndEbook: vi.fn(async (patronId, ebookId) =>
      [...rows.values()].find(row =>
        row.kohaPatronId === patronId
        && row.ebookId === ebookId
        && row.status === "PENDING"
      ) ?? null),
    createPending,
    isUniqueConstraintError: error =>
      typeof error === "object"
      && error !== null
      && "code" in error
      && error.code === "P2002",
  };
  const logs: Array<{ event: string; fields: Readonly<Record<string, string | number | boolean>> }> = [];
  const service = new KohaBackedEbookRequestService({
    enabled: options.enabled ?? true,
    plugin: { createRequest: pluginCreate },
    mappingResolver: { resolve: mappingResolve },
    localRequests: repository,
    logger: { info: (event, fields) => logs.push({ event, fields }) },
  });
  return { service, mappingResolve, pluginCreate, createPending, repository, rows, logs };
}

describe("KohaBackedEbookRequestService disabled state", () => {
  it("fails closed without touching mapping, Koha, or the local database", async () => {
    const test = setup({ enabled: false });
    await expect(test.service.createRequest(command)).resolves.toEqual({
      ok: false,
      code: "PLUGIN_REQUESTS_DISABLED",
      retryable: false,
      correlationId: command.correlationId,
    });
    expect(test.mappingResolve).not.toHaveBeenCalled();
    expect(test.pluginCreate).not.toHaveBeenCalled();
    expect(test.createPending).not.toHaveBeenCalled();
    expect(test.repository.findByPortalRequestId).not.toHaveBeenCalled();
    expect(test.repository.findPendingByPatronAndEbook).not.toHaveBeenCalled();
  });
});

describe("KohaBackedEbookRequestService validation", () => {
  it("accepts the exact command contract", async () => {
    await expect(setup().service.createRequest(command)).resolves.toMatchObject({
      ok: true,
      outcome: "CREATED",
      correlationId: command.correlationId,
    });
  });

  it.each([
    ["zero patron", { ...command, patronId: 0 }],
    ["negative patron", { ...command, patronId: -1 }],
    ["decimal patron", { ...command, patronId: 1.5 }],
    ["unsafe patron", { ...command, patronId: Number.MAX_SAFE_INTEGER + 1 }],
    ["NaN patron", { ...command, patronId: Number.NaN }],
    ["invalid ebook UUID", { ...command, ebookId: "ebook-1" }],
    ["invalid portal request UUID", { ...command, portalRequestId: "request-1" }],
    ["invalid idempotency UUID", { ...command, idempotencyKey: "key-1" }],
    ["invalid correlation UUID", { ...command, correlationId: "correlation-1" }],
    ["missing field", { patronId: command.patronId, ebookId: command.ebookId }],
    ["actor field", { ...command, actorId: 99 }],
    ["source field", { ...command, source: "PORTAL" }],
    ["status field", { ...command, status: "PENDING" }],
    ["staff field", { ...command, approvedBy: "staff" }],
  ])("rejects %s before dependency access", async (_label, invalid) => {
    const test = setup();
    await expect(test.service.createRequest(invalid as KohaBackedRequestCommand)).resolves.toEqual({
      ok: false,
      code: "INVALID_INPUT",
      retryable: false,
    });
    expect(test.mappingResolve).not.toHaveBeenCalled();
    expect(test.pluginCreate).not.toHaveBeenCalled();
    expect(test.createPending).not.toHaveBeenCalled();
  });
});

describe("KohaBackedEbookRequestService mapping and invocation", () => {
  it("passes only the resolved biblionumber and stable supplied identifiers", async () => {
    const test = setup();
    await test.service.createRequest(command);
    expect(test.mappingResolve).toHaveBeenCalledWith(command.ebookId);
    expect(test.pluginCreate).toHaveBeenCalledWith({
      patronId: command.patronId,
      biblioId,
      portalRequestId: command.portalRequestId,
      idempotencyKey: command.idempotencyKey,
      correlationId: command.correlationId,
    });
  });

  it("returns EBOOK_NOT_FOUND when the exact portal UUID is absent", async () => {
    const test = setup({ mapping: null });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "EBOOK_NOT_FOUND",
      retryable: false,
    });
    expect(test.pluginCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["resolver marks stale", { ebookId: command.ebookId, biblioId, valid: false }],
    ["missing biblionumber", { ebookId: command.ebookId, biblioId: 0, valid: true }],
    ["unsafe biblionumber", { ebookId: command.ebookId, biblioId: Number.MAX_SAFE_INTEGER + 1, valid: true }],
    ["wrong portal mapping", { ebookId: duplicatePortalRequestId, biblioId, valid: true }],
  ])("returns INVALID_MAPPING when %s", async (_label, mapping) => {
    const test = setup({ mapping });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_MAPPING",
      retryable: false,
    });
    expect(test.pluginCreate).not.toHaveBeenCalled();
  });

  it("normalizes a mapping exception without leaking it", async () => {
    const test = setup({ mappingError: new Error("database password=secret") });
    const result = await test.service.createRequest(command);
    expect(result).toEqual({
      ok: false,
      code: "INTERNAL_ERROR",
      retryable: false,
      correlationId: command.correlationId,
    });
    expect(JSON.stringify(result)).not.toContain("database password");
  });
});

describe("KohaBackedEbookRequestService plugin outcomes", () => {
  it.each([
    ["CREATED", command.portalRequestId, false],
    ["IDEMPOTENT_REPLAY", command.portalRequestId, true],
    ["DUPLICATE_PENDING", duplicatePortalRequestId, true],
  ] as const)("reconciles %s using the authoritative request ID", async (outcome, authoritativeId, repaired) => {
    const test = setup({ pluginResult: pluginSuccess(outcome, authoritativeId) });
    const result = await test.service.createRequest(command);
    expect(result).toMatchObject({
      ok: true,
      outcome,
      pluginRequest: {
        requestId: 7,
        portalRequestId: authoritativeId,
        patronId: command.patronId,
        biblioId,
        status: "PENDING",
        rowVersion: 1,
      },
      localRequest: { id: authoritativeId, status: "PENDING", issueId: null },
      correlationId: command.correlationId,
      localShadowRepaired: repaired,
    });
    expect(test.rows.size).toBe(1);
    expect(test.rows.has(authoritativeId)).toBe(true);
  });

  it.each([
    ["INVALID_INPUT", "INVALID_UPSTREAM_RESPONSE", false],
    ["INVALID_IDEMPOTENCY_KEY", "INVALID_UPSTREAM_RESPONSE", false],
    ["AUTHENTICATION_REQUIRED", "AUTHENTICATION_REQUIRED", false],
    ["SERVICE_ACCOUNT_NOT_AUTHORIZED", "SERVICE_ACCOUNT_NOT_AUTHORIZED", false],
    ["PATRON_NOT_FOUND", "PATRON_NOT_FOUND", false],
    ["BIBLIO_NOT_FOUND", "BIBLIO_NOT_FOUND", false],
    ["CONTENT_NOT_ELIGIBLE", "CONTENT_NOT_ELIGIBLE", false],
    ["IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_CONFLICT", false],
    ["DIGITAL_CIRCULATION_UNAVAILABLE", "DIGITAL_CIRCULATION_UNAVAILABLE", true],
    ["INTERNAL_ERROR", "INTERNAL_ERROR", true],
    ["INVALID_UPSTREAM_RESPONSE", "INVALID_UPSTREAM_RESPONSE", false],
    ["NETWORK_ERROR", "DIGITAL_CIRCULATION_UNAVAILABLE", true],
  ] as const)("maps plugin %s to %s without a local write", async (pluginCode, expected, retryable) => {
    const test = setup({ pluginResult: pluginFailure(pluginCode, retryable) });
    await expect(test.service.createRequest(command)).resolves.toEqual({
      ok: false,
      code: expected,
      retryable,
      correlationId: command.correlationId,
    });
    expect(test.createPending).not.toHaveBeenCalled();
    expect(test.repository.findByPortalRequestId).not.toHaveBeenCalled();
    expect(test.repository.findPendingByPatronAndEbook).not.toHaveBeenCalled();
  });

  it("normalizes a thrown plugin exception without leaking it", async () => {
    const test = setup({ pluginError: new Error("fetch failed Authorization: Bearer secret") });
    const result = await test.service.createRequest(command);
    expect(result).toEqual({
      ok: false,
      code: "INTERNAL_ERROR",
      retryable: false,
      correlationId: command.correlationId,
    });
    expect(JSON.stringify(result)).not.toMatch(/Bearer|fetch failed/);
  });

  it("maps an unknown dependency result to INTERNAL_ERROR", async () => {
    const test = setup({
      pluginResult: { dependency: "unexpected" } as unknown as KohaDigitalRequestResult,
    });
    await expect(test.service.createRequest(command)).resolves.toEqual({
      ok: false,
      code: "INTERNAL_ERROR",
      retryable: false,
      correlationId: command.correlationId,
    });
    expect(test.createPending).not.toHaveBeenCalled();
  });

  it("rejects a malformed nominal success as INVALID_UPSTREAM_RESPONSE", async () => {
    const test = setup({
      pluginResult: {
        ok: true,
        outcome: "CREATED",
        response: {},
      } as unknown as KohaDigitalRequestResult,
    });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
      retryable: false,
    });
    expect(test.createPending).not.toHaveBeenCalled();
  });

  it.each([
    ["patron mismatch", { patron_id: 99 }],
    ["biblio mismatch", { biblio_id: 99 }],
  ])("rejects an authoritative %s", async (_label, change) => {
    const result = pluginSuccess();
    if (result.ok) Object.assign(result.response.request, change);
    const test = setup({ pluginResult: result });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
    });
    expect(test.createPending).not.toHaveBeenCalled();
  });
});

describe("KohaBackedEbookRequestService local reconciliation", () => {
  it.each(["IDEMPOTENT_REPLAY", "DUPLICATE_PENDING"] as const)(
    "%s returns an existing authoritative shadow without inserting",
    async outcome => {
      const authoritativeId = outcome === "DUPLICATE_PENDING"
        ? duplicatePortalRequestId
        : command.portalRequestId;
      const test = setup({
        pluginResult: pluginSuccess(outcome, authoritativeId),
        existing: shadow(authoritativeId),
      });
      await expect(test.service.createRequest(command)).resolves.toMatchObject({
        ok: true,
        localRequest: { id: authoritativeId },
        localShadowRepaired: false,
      });
      expect(test.createPending).not.toHaveBeenCalled();
      expect(test.rows.size).toBe(1);
    },
  );

  it("rereads the winner of a local unique-constraint race without an insert loop", async () => {
    const uniqueError = { code: "P2002", detail: "must not leak" };
    const test = setup({
      createError: uniqueError,
      onCreateError: rows => rows.set(command.portalRequestId, shadow()),
    });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: true,
      localRequest: { id: command.portalRequestId },
    });
    expect(test.createPending).toHaveBeenCalledTimes(1);
    expect(test.repository.findByPortalRequestId).toHaveBeenCalledTimes(2);
  });

  it("creates the exact authoritative shadow when an older pending row exists", async () => {
    const legacyId = "34652d56-8f52-44dd-9790-c9e28867dd11";
    const test = setup({ existing: shadow(legacyId) });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: true,
      localRequest: { id: command.portalRequestId },
    });
    expect(test.createPending).toHaveBeenCalledWith(expect.objectContaining({
      portalRequestId: command.portalRequestId,
      patronId: command.patronId,
      ebookId: command.ebookId,
    }));
    expect(test.rows.size).toBe(2);
  });

  it.each([
    ["wrong patron", shadow(command.portalRequestId, { kohaPatronId: 99 })],
    ["wrong ebook", shadow(command.portalRequestId, { ebookId: duplicatePortalRequestId })],
    ["non-pending state", shadow(command.portalRequestId, { status: "APPROVED" as "PENDING" })],
    ["loan attached", shadow(command.portalRequestId, { issueId: duplicatePortalRequestId as null })],
    ["wrong biblio", shadow(command.portalRequestId, {
      ebook: { ...shadow().ebook, kohaBiblioId: 99 },
    })],
  ])("fails safely for a conflicting local shadow: %s", async (_label, existing) => {
    const test = setup({ existing });
    await expect(test.service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "LOCAL_RECONCILIATION_FAILED",
      retryable: true,
      authoritativeRequest: {
        requestId: 7,
        portalRequestId: command.portalRequestId,
      },
    });
  });

  it("returns safe repair identifiers when Koha commits but the local insert fails", async () => {
    const test = setup({ createError: new Error("Prisma DSN and password must not leak") });
    const result = await test.service.createRequest(command);
    expect(result).toEqual({
      ok: false,
      code: "LOCAL_RECONCILIATION_FAILED",
      retryable: true,
      correlationId: command.correlationId,
      authoritativeRequest: {
        requestId: 7,
        portalRequestId: command.portalRequestId,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/Prisma|password|DSN/);
  });

  it("repairs a failed shadow on replay using exactly the same operation identifiers", async () => {
    const calls: KohaBackedRequestCommand[] = [];
    let pluginAttempt = 0;
    let localAttempt = 0;
    const rows = new Map<string, PortalRequestShadow>();
    const service = new KohaBackedEbookRequestService({
      enabled: true,
      mappingResolver: {
        resolve: async ebookId => ({ ebookId, biblioId, valid: true }),
      },
      plugin: {
        createRequest: async pluginCommand => {
          calls.push({ ...pluginCommand, ebookId: command.ebookId });
          return pluginSuccess(pluginAttempt++ === 0 ? "CREATED" : "IDEMPOTENT_REPLAY");
        },
      },
      localRequests: {
        findByPortalRequestId: async id => rows.get(id) ?? null,
        findPendingByPatronAndEbook: async (patronId, ebookId) =>
          [...rows.values()].find(row =>
            row.kohaPatronId === patronId
            && row.ebookId === ebookId
            && row.status === "PENDING"
          ) ?? null,
        createPending: async input => {
          if (localAttempt++ === 0) throw new Error("temporary local failure");
          const value = shadow(input.portalRequestId);
          rows.set(value.id, value);
          return value;
        },
        isUniqueConstraintError: () => false,
      },
    });
    await expect(service.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "LOCAL_RECONCILIATION_FAILED",
    });
    await expect(service.createRequest(command)).resolves.toMatchObject({
      ok: true,
      outcome: "IDEMPOTENT_REPLAY",
      localShadowRepaired: true,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toMatchObject({
      portalRequestId: command.portalRequestId,
      idempotencyKey: command.idempotencyKey,
      correlationId: command.correlationId,
    });
  });

  it("never sends the plugin numeric request ID to local persistence", async () => {
    const test = setup();
    await test.service.createRequest(command);
    expect(test.createPending).toHaveBeenCalledWith({
      portalRequestId: command.portalRequestId,
      patronId: command.patronId,
      ebookId: command.ebookId,
      requestedAt: new Date("2026-07-23T12:00:00Z"),
    });
    expect(JSON.stringify(test.createPending.mock.calls)).not.toContain("requestId");
  });
});

describe("KohaBackedEbookRequestService security and scope", () => {
  it("logs only allowlisted operational metadata", async () => {
    const test = setup();
    await test.service.createRequest(command);
    const serialized = JSON.stringify(test.logs);
    expect(serialized).toContain(command.correlationId);
    expect(serialized).toContain(command.portalRequestId);
    expect(serialized).toContain('"pluginRequestId":7');
    expect(serialized).not.toMatch(/Authorization|Bearer|access_token|client_secret|password|\\.pdf/i);
  });

  it("keeps both request authorities exclusively selected at the HTTP boundary", () => {
    const server = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");
    const legacyService = readFileSync(new URL("./ebookRequestService.ts", import.meta.url), "utf8");
    expect(server).toContain('app.post("/api/ebook-requests",requirePatron,createRequest)');
    expect(server).toContain("createEbookRequestHandler");
    expect(server).toContain("requestLegacy:requestEbook");
    expect(server).toContain("createKohaBackedService:createKohaBackedRequestService");
    expect(legacyService).not.toContain("KohaBackedEbookRequestService");
  });

  it("does not add a plugin request field or integration reference to Prisma or React", () => {
    const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
    const app = readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
    const requestModel = schema.match(/model EbookAccessRequest \{[\s\S]*?\n\}/)?.[0] ?? "";
    // Request shadows keep portal_request_id as EbookAccessRequest.id. Loan-shadow fields may exist on EbookIssue.
    expect(requestModel).toContain("id                         String             @id @default(uuid())");
    expect(requestModel).not.toMatch(/pluginRequestId|plugin_request_id|kohaRequestId|koha_request_id|pluginLoanId|rowVersion/);
    expect(app).not.toContain("KohaBackedEbookRequestService");
  });
});
