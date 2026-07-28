import { readFileSync } from "node:fs";
import type { RequestHandler } from "express";
import { describe, expect, it, vi } from "vitest";
import type { SafePatronUser } from "../koha/kohaTypes.js";
import type {
  KohaBackedRequestErrorCode,
  KohaBackedRequestCommand,
  KohaBackedRequestResult,
  PortalRequestShadow,
} from "../services/kohaBackedEbookRequestService.js";
import {
  createEbookRequestHandler,
  kohaBackedRequestHttpErrorMapping,
} from "./ebookRequestRoute.js";

const ebookId = "1f661d0e-0e9e-4b22-89f5-14f137c980d7";
const operationIds = [
  "6ae77f0a-0d60-43f3-b1ae-d034b4912038",
  "85081fac-0e50-48b1-ba96-fe2871974ae2",
  "23fb54fd-21dd-4b52-9834-dfe369f79d9a",
];
const patron: SafePatronUser = {
  role: "PATRON",
  kohaPatronId: "53",
  cardnumber: "student-card",
  firstname: "Test",
  surname: "Student",
  categoryCode: "STUDENT",
  branchCode: "MAIN",
  department: "Computing",
  email: "student@example.test",
};
const publicRequest = {
  request_id: operationIds[0],
  patron_id: "53",
  ebook_id: ebookId,
  biblio_id: "1",
  title: "Protected title",
  author: "Test Author",
  status: "pending",
  requested_at: "2026-07-23T12:00:00.000Z",
  approved_at: null,
  rejected_at: null,
  rejection_reason: null,
  issue: null,
};
const localRequest = {
  id: operationIds[0],
  kohaPatronId: 53,
  ebookId,
  status: "PENDING",
} as unknown as PortalRequestShadow;

function success(outcome: "CREATED" | "IDEMPOTENT_REPLAY" | "DUPLICATE_PENDING"): KohaBackedRequestResult {
  return {
    ok: true,
    outcome,
    pluginRequest: {
      requestId: 7,
      portalRequestId: operationIds[0],
      patronId: 53,
      biblioId: 1,
      status: "PENDING",
      requestedAt: "2026-07-23T12:00:00Z",
      rowVersion: 1,
    },
    localRequest,
    correlationId: operationIds[2],
    localShadowRepaired: outcome !== "CREATED",
  };
}

function failure(
  code: KohaBackedRequestErrorCode,
  retryable = false,
): KohaBackedRequestResult {
  return {
    ok: false,
    code,
    retryable,
    correlationId: operationIds[2],
    ...(code === "LOCAL_RECONCILIATION_FAILED"
      ? {
          authoritativeRequest: {
            requestId: 7,
            portalRequestId: "78601053-275b-4ca6-95a5-0402c851fb3b",
          },
        }
      : {}),
  };
}

function setup(options: {
  enabled?: boolean;
  kohaResult?: KohaBackedRequestResult;
  legacyResult?: {
    created: boolean;
    activeIssue: unknown | null;
    request: unknown | null;
  };
  legacyEbook?: { id: string } | null;
  mappingValid?: boolean;
  randomIds?: string[];
} = {}) {
  const requestLegacy = vi.fn(async () => options.legacyResult ?? {
    created: true,
    activeIssue: null,
    request: { internal: "legacy-request" },
  });
  const kohaCreate = vi.fn(async (_command: KohaBackedRequestCommand) =>
    options.kohaResult ?? success("CREATED"));
  const createKohaBackedService = vi.fn(() => ({ createRequest: kohaCreate }));
  const getLegacyEbook = vi.fn(async () =>
    options.legacyEbook === undefined ? { id: ebookId } : options.legacyEbook);
  const validateLegacyMapping = vi.fn(async () => options.mappingValid ?? true);
  const serializeRequest = vi.fn(() => publicRequest);
  const serializeIssue = vi.fn(() => ({ issue_id: "issue-1" }));
  const ids = [...(options.randomIds ?? operationIds)];
  const randomUUID = vi.fn(() => ids.shift() ?? operationIds[0]);
  const logs: Array<{ event: string; fields: Readonly<Record<string, string | number | boolean>> }> = [];
  const handler = createEbookRequestHandler({
    digitalCirculationPluginRequestsEnabled: options.enabled ?? false,
    getLegacyEbook,
    validateLegacyMapping,
    requestLegacy,
    createKohaBackedService,
    serializeRequest,
    serializeIssue,
    randomUUID,
    logger: { info: (event, fields) => logs.push({ event, fields }) },
  });
  return {
    handler,
    requestLegacy,
    kohaCreate,
    createKohaBackedService,
    getLegacyEbook,
    validateLegacyMapping,
    serializeRequest,
    serializeIssue,
    randomUUID,
    logs,
  };
}

async function invoke(
  handler: RequestHandler,
  options: {
    body?: unknown;
    patron?: SafePatronUser;
  } = {},
) {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    status: vi.fn(function (this: { statusCode: number }, status: number) {
      this.statusCode = status;
      return this;
    }),
    json: vi.fn(function (this: { body: unknown }, body: unknown) {
      this.body = body;
      return this;
    }),
  };
  const next = vi.fn();
  await handler({
    body: options.body ?? { ebook_id: ebookId },
    session: { user: options.patron ?? patron },
  } as never, response as never, next);
  return { response, next };
}

describe("eBook request route with feature flag disabled", () => {
  it("preserves the legacy created response and never constructs the Koha service", async () => {
    const test = setup();
    const { response, next } = await invoke(test.handler);
    expect(next).not.toHaveBeenCalled();
    expect(test.getLegacyEbook).toHaveBeenCalledWith(ebookId);
    expect(test.validateLegacyMapping).toHaveBeenCalledWith({ id: ebookId });
    expect(test.requestLegacy).toHaveBeenCalledWith(ebookId, patron);
    expect(test.createKohaBackedService).not.toHaveBeenCalled();
    expect(test.kohaCreate).not.toHaveBeenCalled();
    expect(test.randomUUID).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(201);
    expect(response.body).toEqual({
      success: true,
      state: "pending",
      message: "Your request is pending librarian approval.",
      request: publicRequest,
    });
  });

  it("preserves the legacy duplicate-pending response", async () => {
    const test = setup({
      legacyResult: {
        created: false,
        activeIssue: null,
        request: { internal: "existing" },
      },
    });
    const { response } = await invoke(test.handler);
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      success: true,
      state: "pending",
      message: "Your existing request is still pending librarian approval.",
      request: publicRequest,
    });
    expect(test.createKohaBackedService).not.toHaveBeenCalled();
  });

  it("preserves the legacy active-loan response", async () => {
    const test = setup({
      legacyResult: {
        created: false,
        activeIssue: { id: "issue-1" },
        request: null,
      },
    });
    const { response } = await invoke(test.handler);
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      success: true,
      state: "active",
      message: "You already have an active loan for this eBook.",
      issue: { issue_id: "issue-1" },
      request: null,
    });
  });

  it("forwards the original legacy failure without constructing the Koha path", async () => {
    const legacyError = new Error("legacy database failure");
    const test = setup();
    test.requestLegacy.mockRejectedValueOnce(legacyError);
    const { next } = await invoke(test.handler);
    expect(next).toHaveBeenCalledWith(legacyError);
    expect(test.createKohaBackedService).not.toHaveBeenCalled();
    expect(test.kohaCreate).not.toHaveBeenCalled();
  });
});

describe("eBook request route with Koha authority enabled", () => {
  it("uses the authenticated patron and generates three stable distinct UUIDs", async () => {
    const test = setup({ enabled: true });
    const { response } = await invoke(test.handler);
    expect(test.randomUUID).toHaveBeenCalledTimes(3);
    expect(new Set(operationIds).size).toBe(3);
    operationIds.forEach(value => expect(value).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    ));
    expect(test.createKohaBackedService).toHaveBeenCalledTimes(1);
    expect(test.createKohaBackedService).toHaveBeenCalledWith(patron);
    expect(test.kohaCreate).toHaveBeenCalledTimes(1);
    expect(test.kohaCreate).toHaveBeenCalledWith({
      patronId: 53,
      ebookId,
      portalRequestId: operationIds[0],
      idempotencyKey: operationIds[1],
      correlationId: operationIds[2],
    });
    expect(test.requestLegacy).not.toHaveBeenCalled();
    expect(test.getLegacyEbook).not.toHaveBeenCalled();
    expect(test.validateLegacyMapping).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(201);
  });

  it.each([
    ["CREATED", 201, "Your request is pending librarian approval."],
    ["IDEMPOTENT_REPLAY", 200, "Your existing request is still pending librarian approval."],
    ["DUPLICATE_PENDING", 200, "Your existing request is still pending librarian approval."],
  ] as const)("maps %s to the existing public response", async (outcome, status, message) => {
    const test = setup({ enabled: true, kohaResult: success(outcome) });
    const { response } = await invoke(test.handler);
    expect(response.statusCode).toBe(status);
    expect(response.body).toEqual({
      success: true,
      state: "pending",
      message,
      request: publicRequest,
    });
    expect(test.serializeRequest).toHaveBeenCalledWith(localRequest);
    expect(JSON.stringify(response.body)).not.toMatch(
      /pluginRequest|rowVersion|correlation|localShadow|oauth|token/i,
    );
  });

  it.each([
    ["patronId", 999],
    ["actorId", 999],
    ["borrowernumber", 999],
    ["source", "PORTAL"],
    ["status", "PENDING"],
    ["portalRequestId", operationIds[0]],
    ["idempotencyKey", operationIds[1]],
    ["correlationId", operationIds[2]],
  ])("rejects body-supplied authority field %s before either service", async (field, value) => {
    const test = setup({ enabled: true });
    const { next } = await invoke(test.handler, {
      body: { ebook_id: ebookId, [field]: value },
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(test.createKohaBackedService).not.toHaveBeenCalled();
    expect(test.kohaCreate).not.toHaveBeenCalled();
    expect(test.requestLegacy).not.toHaveBeenCalled();
  });

  it.each(["", "0", "-1", "1.5", "not-a-number"])(
    "rejects invalid authenticated Koha patron ID %s before service construction",
    async kohaPatronId => {
      const test = setup({ enabled: true });
      const { response } = await invoke(test.handler, {
        patron: { ...patron, kohaPatronId },
      });
      expect(response.statusCode).toBe(401);
      expect(response.body).toEqual({
        error: {
          code: "AUTHENTICATION_REQUIRED",
          message: "The authenticated Koha patron identity is invalid.",
        },
      });
      expect(test.createKohaBackedService).not.toHaveBeenCalled();
      expect(test.kohaCreate).not.toHaveBeenCalled();
      expect(test.randomUUID).not.toHaveBeenCalled();
    },
  );

  it("keeps authenticated patron snapshots request-scoped under concurrency", async () => {
    const test = setup({
      enabled: true,
      randomIds: [...operationIds, ...operationIds],
    });
    const other = { ...patron, kohaPatronId: "54", cardnumber: "other-card" };
    await Promise.all([
      invoke(test.handler, { patron }),
      invoke(test.handler, { patron: other }),
    ]);
    expect(test.createKohaBackedService.mock.calls).toEqual([[patron], [other]]);
    expect(test.kohaCreate.mock.calls.map(call => call[0].patronId).sort()).toEqual([53, 54]);
  });
});

describe("Koha-backed route error mapping and no fallback", () => {
  it.each(Object.entries(kohaBackedRequestHttpErrorMapping))(
    "maps %s to HTTP $1 safely",
    async (code, mapping) => {
      const retryable = [
        "DIGITAL_CIRCULATION_UNAVAILABLE",
        "LOCAL_RECONCILIATION_FAILED",
      ].includes(code);
      const test = setup({
        enabled: true,
        kohaResult: failure(code as KohaBackedRequestErrorCode, retryable),
      });
      const { response, next } = await invoke(test.handler);
      expect(next).not.toHaveBeenCalled();
      expect(response.statusCode).toBe(mapping.status);
      expect(response.body).toEqual({
        error: {
          code,
          message: mapping.message,
          ...(retryable ? { retryable: true } : {}),
        },
      });
      expect(JSON.stringify(response.body)).not.toMatch(
        /Prisma|SQL|stack|allowlist|borrowernumber|oauth|secret|token|plugin_jzl|\\.pdf/i,
      );
      expect(test.requestLegacy).not.toHaveBeenCalled();
      expect(test.getLegacyEbook).not.toHaveBeenCalled();
    },
  );

  it.each([
    "DIGITAL_CIRCULATION_UNAVAILABLE",
    "LOCAL_RECONCILIATION_FAILED",
    "INVALID_UPSTREAM_RESPONSE",
    "SERVICE_ACCOUNT_NOT_AUTHORIZED",
  ] as const)("never falls back to legacy after %s", async code => {
    const test = setup({
      enabled: true,
      kohaResult: failure(code, true),
    });
    await invoke(test.handler);
    expect(test.kohaCreate).toHaveBeenCalledTimes(1);
    expect(test.requestLegacy).not.toHaveBeenCalled();
    expect(test.getLegacyEbook).not.toHaveBeenCalled();
    expect(test.validateLegacyMapping).not.toHaveBeenCalled();
  });

  it("logs safe reconciliation repair identifiers without returning them", async () => {
    const test = setup({
      enabled: true,
      kohaResult: failure("LOCAL_RECONCILIATION_FAILED", true),
    });
    const { response } = await invoke(test.handler);
    expect(test.logs).toEqual([
      {
        event: "EBOOK_REQUEST_ROUTE_RESULT",
        fields: expect.objectContaining({
          authority: "koha",
          patronId: 53,
          ebookId,
          portalRequestId: operationIds[0],
          correlationId: operationIds[2],
          authoritativePortalRequestId: "78601053-275b-4ca6-95a5-0402c851fb3b",
          pluginRequestId: 7,
          code: "LOCAL_RECONCILIATION_FAILED",
          httpStatus: 503,
        }),
      },
    ]);
    expect(JSON.stringify(response.body)).not.toMatch(
      /78601053|pluginRequestId|authoritative|Prisma|stack/i,
    );
  });
});

describe("request-route integration scope", () => {
  it("keeps one authenticated public request route and both authority branches", () => {
    const server = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");
    const route = readFileSync(new URL("./ebookRequestRoute.ts", import.meta.url), "utf8");
    expect(server.match(/app\.post\("\/api\/ebook-requests"/g)).toHaveLength(1);
    expect(server).toContain('app.post("/api/ebook-requests",requirePatron,createRequest)');
    expect(route).toContain("if (dependencies.digitalCirculationPluginRequestsEnabled)");
    expect(route).toContain("requestLegacy");
    expect(route).toContain("createKohaBackedService");
    expect(route).not.toContain("KohaDigitalCirculationClient");
  });

  it("does not import route integration into React or alter the Prisma contract", () => {
    const app = readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
    const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
    const requestModel = schema.match(/model EbookAccessRequest \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(app).not.toMatch(/ebookRequestRoute|KohaBackedEbookRequest/);
    // Request-shadow contract remains id-as-portal_request_id; EbookIssue may hold plugin loan shadow fields.
    expect(requestModel).not.toMatch(/pluginRequestId|plugin_request_id|kohaRequestId|koha_request_id|pluginLoanId|rowVersion/);
  });
});
