import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../config.js";
import { KohaDigitalCirculationClient } from "./KohaDigitalCirculationClient.js";
import type {
  KohaDigitalRequestCommand,
  KohaDigitalRequestResponse,
} from "./kohaTypes.js";

const config = {
  nodeEnv: "test",
  port: 3000,
  kohaApiUrl: "http://koha.test/api/v1",
  kohaClientId: "client",
  kohaClientSecret: "secret",
  useSimulatedKoha: false,
  sessionSecret: "1234567890123456",
  sessionCookieName: "test",
  patronVerifyPath: "/auth/password/validation",
  patronAuthTimeoutMs: 10000,
  adminVerifyPath: "/patrons",
  trustProxy: false,
  databaseUrl: "postgresql://x:x@localhost/x",
  databasePoolMax: 1,
  databaseSsl: false,
  sessionTableName: "portal_sessions",
  issueExpiryJobEnabled: false,
  issueExpiryJobIntervalMs: 60000,
  legacyDataFile: "./data-store.json",
  kohaOauthTokenPath: "/oauth/token",
  kohaEbookMetadataPath: "/contrib/ebookcontent/ebooks/{biblioId}/metadata",
  kohaEbookContentPath: "/contrib/ebookcontent/ebooks/{biblioId}/content",
  digitalCirculationPluginRequestsEnabled: false,
  digitalCirculationPluginLoansEnabled: false,
  digitalCirculationPluginReaderEnabled: false,
  digitalCirculationPluginReturnsEnabled: false,
  kohaDigitalCirculationRequestPath: "/contrib/jzl-digital-circulation/requests",
  kohaDigitalCirculationPatronLoansPath: "/contrib/jzl-digital-circulation/patrons/{patronId}/loans",
  kohaDigitalCirculationLoanReturnPath: "/contrib/jzl-digital-circulation/loans/{loanId}/return",
  kohaFileRequestTimeoutMs: 30000,
  kohaAllowedUploadCategory: "EBOOK_PDF",
  kohaOauthRefreshSkewSeconds: 60,
} satisfies AppConfig;

const command: KohaDigitalRequestCommand = {
  portalRequestId: "6ae77f0a-0d60-43f3-b1ae-d034b4912038",
  patronId: 51,
  biblioId: 1,
  idempotencyKey: "7f81ade0-9620-452f-89d9-d833f2ce351a",
  correlationId: "85081fac-0e50-48b1-ba96-fe2871974ae2",
};

function success(
  change: Partial<Omit<KohaDigitalRequestResponse, "request">> & {
    request?: Partial<KohaDigitalRequestResponse["request"]>;
    unknown?: string;
  } = {},
) {
  const { request: requestChange, ...topLevelChange } = change;
  return {
    request: {
      request_id: 1,
      portal_request_id: command.portalRequestId,
      patron_id: command.patronId,
      biblio_id: command.biblioId,
      status: "PENDING",
      requested_at: "2026-07-23T12:00:00.000Z",
      row_version: 1,
      ...requestChange,
    },
    idempotent_replay: false,
    duplicate_pending: false,
    correlation_id: command.correlationId,
    ...topLevelChange,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup() {
  const tokenClient = {
    getServiceAccessToken: vi.fn().mockResolvedValue("service-token"),
    clearServiceAccessToken: vi.fn(),
  };
  return {
    tokenClient,
    client: new KohaDigitalCirculationClient(config, tokenClient),
  };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("request construction and validation", () => {
  it("posts the exact wire contract to the configured relative endpoint", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(success(), 201));
    const { client, tokenClient } = setup();
    await expect(client.createRequest(command)).resolves.toMatchObject({ ok: true, outcome: "CREATED" });
    expect(tokenClient.getServiceAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://koha.test/api/v1/contrib/jzl-digital-circulation/requests");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer service-token",
      "Content-Type": "application/json",
      "Idempotency-Key": command.idempotencyKey,
      "X-Correlation-ID": command.correlationId,
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      portal_request_id: command.portalRequestId,
      patron_id: command.patronId,
      biblio_id: command.biblioId,
    });
    expect(String(init?.body)).not.toMatch(/actor|source|token/i);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["missing portal request ID", { ...command, portalRequestId: undefined }],
    ["blank portal request ID", { ...command, portalRequestId: "" }],
    ["malformed portal request ID", { ...command, portalRequestId: "not-a-uuid" }],
    ["blank correlation ID", { ...command, correlationId: "" }],
    ["malformed correlation ID", { ...command, correlationId: "not-a-uuid" }],
    ["zero patron ID", { ...command, patronId: 0 }],
    ["negative patron ID", { ...command, patronId: -1 }],
    ["decimal patron ID", { ...command, patronId: 1.5 }],
    ["NaN patron ID", { ...command, patronId: Number.NaN }],
    ["infinite patron ID", { ...command, patronId: Number.POSITIVE_INFINITY }],
    ["unsafe patron ID", { ...command, patronId: Number.MAX_SAFE_INTEGER + 1 }],
    ["zero biblio ID", { ...command, biblioId: 0 }],
    ["negative biblio ID", { ...command, biblioId: -1 }],
    ["decimal biblio ID", { ...command, biblioId: 1.5 }],
    ["unsafe biblio ID", { ...command, biblioId: Number.MAX_SAFE_INTEGER + 1 }],
    ["object biblio ID", { ...command, biblioId: {} }],
    ["additional command field", { ...command, actorPatronId: 53 }],
    ["array command", []],
    ["arbitrary object", { idempotencyKey: command.idempotencyKey }],
  ])("rejects %s before token or network access", async (_label, invalid) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { client, tokenClient } = setup();
    const result = await client.createRequest(invalid as KohaDigitalRequestCommand);
    expect(result).toMatchObject({ ok: false, httpStatus: null, code: "INVALID_INPUT", retryable: false });
    expect(tokenClient.getServiceAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "not-a-uuid", {}, []])(
    "classifies malformed idempotency key %j without a network call",
    async (idempotencyKey) => {
      const fetchMock = vi.spyOn(globalThis, "fetch");
      const { client, tokenClient } = setup();
      const result = await client.createRequest({ ...command, idempotencyKey } as KohaDigitalRequestCommand);
      expect(result).toMatchObject({ ok: false, httpStatus: null, code: "INVALID_IDEMPOTENCY_KEY" });
      expect(tokenClient.getServiceAccessToken).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("success and response integrity", () => {
  it.each([
    [201, false, false, "CREATED"],
    [200, true, false, "IDEMPOTENT_REPLAY"],
    [200, false, true, "DUPLICATE_PENDING"],
  ] as const)("classifies HTTP %i flags %s/%s as %s", async (status, replay, duplicate, outcome) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(success({
      idempotent_replay: replay,
      duplicate_pending: duplicate,
      unknown: "discard-me",
      request: { unknown_request_field: "discard-me" } as never,
    }), status));
    const result = await setup().client.createRequest(command);
    expect(result).toMatchObject({ ok: true, httpStatus: status, outcome });
    if (!result.ok) throw new Error("Expected success");
    expect(result.response).toEqual(success({
      idempotent_replay: replay,
      duplicate_pending: duplicate,
    }));
    expect(result.response).not.toHaveProperty("unknown");
    expect(result.response.request).not.toHaveProperty("unknown_request_field");
  });

  it.each([
    ["portal request mismatch", success({ request: { portal_request_id: "78601053-275b-4ca6-95a5-0402c851fb3b" } })],
    ["patron mismatch", success({ request: { patron_id: 999 } })],
    ["biblio mismatch", success({ request: { biblio_id: 999 } })],
    ["correlation mismatch", success({ correlation_id: "78601053-275b-4ca6-95a5-0402c851fb3b" })],
    ["invalid request ID", success({ request: { request_id: 0 } })],
    ["invalid row version", success({ request: { row_version: 0 } })],
    ["wrong status", success({ request: { status: "APPROVED" as "PENDING" } })],
    ["invalid timestamp", success({ request: { requested_at: "not-a-date" } })],
    ["contradictory flags", success({ idempotent_replay: true, duplicate_pending: true })],
    ["201 replay mismatch", success({ idempotent_replay: true })],
    ["201 duplicate mismatch", success({ duplicate_pending: true })],
  ])("rejects %s", async (_label, response) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(response, 201));
    await expect(setup().client.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
      retryable: false,
    });
  });

  it("accepts the authoritative portal request ID for a duplicate-pending result", async () => {
    const authoritativePortalRequestId = "78601053-275b-4ca6-95a5-0402c851fb3b";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(success({
      request: { portal_request_id: authoritativePortalRequestId },
      duplicate_pending: true,
    }), 200));
    await expect(setup().client.createRequest(command)).resolves.toMatchObject({
      ok: true,
      outcome: "DUPLICATE_PENDING",
      response: {
        request: { portal_request_id: authoritativePortalRequestId },
      },
    });
  });

  it.each([
    ["200 without outcome flags", 200, success()],
    ["malformed JSON", 201, "{broken"],
    ["empty body", 201, ""],
  ])("rejects %s", async (_label, status, body) => {
    const response = typeof body === "string"
      ? new Response(body, { status, headers: { "Content-Type": "application/json" } })
      : json(body, status);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    await expect(setup().client.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
    });
  });
});

describe("error normalization and OAuth refresh", () => {
  it.each([
    [400, "INVALID_INPUT", false],
    [400, "INVALID_IDEMPOTENCY_KEY", false],
    [403, "SERVICE_ACCOUNT_NOT_AUTHORIZED", false],
    [404, "PATRON_NOT_FOUND", false],
    [404, "BIBLIO_NOT_FOUND", false],
    [409, "CONTENT_NOT_ELIGIBLE", false],
    [409, "IDEMPOTENCY_CONFLICT", false],
    [500, "INTERNAL_ERROR", true],
    [503, "DIGITAL_CIRCULATION_UNAVAILABLE", true],
  ] as const)("preserves HTTP %i %s", async (status, code, retryable) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: { code, message: "Safe upstream message." } }, status));
    await expect(setup().client.createRequest(command)).resolves.toEqual({
      ok: false,
      httpStatus: status,
      code,
      message: "Safe upstream message.",
      retryable,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["malformed envelope", 403, { error: "denied" }],
    ["unknown code", 409, { error: { code: "UNKNOWN", message: "Unknown." } }],
    ["wrong status for code", 404, { error: { code: "CONTENT_NOT_ELIGIBLE", message: "Wrong." } }],
    ["empty error message", 400, { error: { code: "INVALID_INPUT", message: "" } }],
  ])("rejects %s", async (_label, status, body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(body, status));
    await expect(setup().client.createRequest(command)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
      retryable: false,
    });
  });

  it.each([
    new TypeError("offline with sensitive transport details"),
    new DOMException("timed out", "TimeoutError"),
  ])("normalizes transport failure without exposing details", async (error) => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(error);
    await expect(setup().client.createRequest(command)).resolves.toEqual({
      ok: false,
      httpStatus: null,
      code: "NETWORK_ERROR",
      message: "The Koha digital circulation service is unavailable.",
      retryable: true,
    });
  });

  it("normalizes token acquisition failure without invoking fetch", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { client, tokenClient } = setup();
    tokenClient.getServiceAccessToken.mockRejectedValue(new Error("secret-bearing OAuth failure"));
    await expect(client.createRequest(command)).resolves.toMatchObject({ ok: false, code: "NETWORK_ERROR" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears the cached token and retries the exact request once after 401", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Expired." } }, 401))
      .mockResolvedValueOnce(json(success(), 201));
    const { client, tokenClient } = setup();
    tokenClient.getServiceAccessToken
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    await expect(client.createRequest(command)).resolves.toMatchObject({ ok: true, outcome: "CREATED" });
    expect(tokenClient.clearServiceAccessToken).toHaveBeenCalledTimes(1);
    expect(tokenClient.getServiceAccessToken).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.body).toBe(fetchMock.mock.calls[1][1]?.body);
    const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(firstHeaders["Idempotency-Key"]).toBe(secondHeaders["Idempotency-Key"]);
    expect(firstHeaders["X-Correlation-ID"]).toBe(secondHeaders["X-Correlation-ID"]);
    expect(firstHeaders.Authorization).toBe("Bearer expired-token");
    expect(secondHeaders.Authorization).toBe("Bearer fresh-token");
  });

  it("returns safe authentication failure after the second 401", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Expired." } }, 401))
      .mockResolvedValueOnce(new Response("Authentication failure.", { status: 401 }));
    const { client, tokenClient } = setup();
    await expect(client.createRequest(command)).resolves.toEqual({
      ok: false,
      httpStatus: 401,
      code: "AUTHENTICATION_REQUIRED",
      message: "Koha authentication was rejected.",
      retryable: false,
    });
    expect(tokenClient.clearServiceAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never includes tokens or transport errors in logs", async () => {
    const log = vi.mocked(console.info);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("transport-secret"));
    await setup().client.createRequest(command);
    const output = JSON.stringify(log.mock.calls);
    expect(output).toContain(command.correlationId);
    expect(output).not.toContain("service-token");
    expect(output).not.toContain("transport-secret");
    expect(output).not.toContain("Authorization");
  });
});

describe("request authority integration scope", () => {
  it("keeps request creation behind the factory and loan sync behind the My Loans path", () => {
    const server = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");
    const service = readFileSync(new URL("../services/ebookRequestService.ts", import.meta.url), "utf8");
    const route = readFileSync(new URL("../routes/ebookRequestRoute.ts", import.meta.url), "utf8");
    const factory = readFileSync(new URL("../services/kohaBackedEbookRequestFactory.ts", import.meta.url), "utf8");
    const sync = readFileSync(new URL("../services/digitalLoanSyncService.ts", import.meta.url), "utf8");
    expect(server).toContain('app.post("/api/ebook-requests",requirePatron,createRequest)');
    expect(server).toContain("requestLegacy:requestEbook");
    expect(server).toContain("syncAuthoritativeLoansForPatron");
    expect(server).toContain("new KohaDigitalCirculationClient");
    expect(service).not.toContain("KohaDigitalCirculationClient");
    expect(route).not.toContain("KohaDigitalCirculationClient");
    expect(factory).toContain("new KohaDigitalCirculationClient");
    expect(sync).toContain("listPatronDigitalLoans");
  });
});

const loanCommand = {
  patronId: 50,
  page: 1,
  perPage: 100,
  correlationId: "85081fac-0e50-48b1-ba96-fe2871974ae2",
};

function sampleLoan(overrides: Record<string, unknown> = {}) {
  return {
    loan_id: 1,
    request_id: 7,
    portal_request_id: "3e5e9b3c-6e6d-4219-ab4c-71a316c663b1",
    patron_id: 50,
    biblio_id: 1,
    status: "ACTIVE",
    started_at: "2026-07-24T17:27:14Z",
    due_at: "2026-08-07T17:27:14Z",
    returned_at: null,
    revoked_at: null,
    expired_at: null,
    renewal_count: 0,
    row_version: 1,
    created_at: "2026-07-24T17:27:14Z",
    updated_at: "2026-07-24T17:27:14Z",
    ...overrides,
  };
}

function loanList(loans = [sampleLoan()], pagination = { page: 1, per_page: 100, total: 1, total_pages: 1 }) {
  return { loans, pagination };
}

describe("listPatronDigitalLoans request construction", () => {
  it("GETs the exact patron loans path with page and per_page", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(loanList()));
    const { client, tokenClient } = setup();
    await expect(client.listPatronDigitalLoans(loanCommand)).resolves.toMatchObject({ ok: true });
    expect(tokenClient.getServiceAccessToken).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://koha.test/api/v1/contrib/jzl-digital-circulation/patrons/50/loans?page=1&per_page=100");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer service-token",
      "X-Correlation-ID": loanCommand.correlationId,
    });
    expect(init?.headers).not.toHaveProperty("Cookie");
    expect(init?.headers).not.toHaveProperty("Content-Type");
    expect(String(init?.headers)).not.toMatch(/session|password|client_secret/i);
  });

  it("URL-encodes the patron ID path segment", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(loanList([sampleLoan({ patron_id: 99 })], {
      page: 1, per_page: 20, total: 1, total_pages: 1,
    })));
    await setup().client.listPatronDigitalLoans({ ...loanCommand, patronId: 99, perPage: 20 });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/patrons/99/loans?");
  });

  it.each([
    ["zero patron", { ...loanCommand, patronId: 0 }],
    ["per_page above 100", { ...loanCommand, perPage: 101 }],
    ["malformed correlation", { ...loanCommand, correlationId: "nope" }],
    ["extra field", { ...loanCommand, actorId: 53 }],
  ])("rejects %s before network access", async (_label, invalid) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { client, tokenClient } = setup();
    await expect(client.listPatronDigitalLoans(invalid as typeof loanCommand)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_INPUT",
      httpStatus: null,
    });
    expect(tokenClient.getServiceAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("listPatronDigitalLoans success and schema", () => {
  it("accepts a strict valid envelope", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(loanList()));
    const result = await setup().client.listPatronDigitalLoans(loanCommand);
    expect(result).toMatchObject({ ok: true, httpStatus: 200 });
    if (!result.ok) throw new Error("expected success");
    expect(result.response.loans[0].loan_id).toBe(1);
  });

  it("normalizes live naive Digital Circulation timestamps to UTC at the client boundary", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(loanList([sampleLoan({
      started_at: "2026-07-26 09:24:48",
      due_at: "2026-08-09 09:24:48",
      created_at: "2026-07-26 09:24:48",
      updated_at: "2026-07-26 09:24:48",
      returned_at: null,
      revoked_at: null,
      expired_at: null,
    })])));
    const result = await setup().client.listPatronDigitalLoans(loanCommand);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error("expected success");
    expect(result.response.loans[0]).toMatchObject({
      started_at: "2026-07-26T09:24:48.000Z",
      due_at: "2026-08-09T09:24:48.000Z",
      created_at: "2026-07-26T09:24:48.000Z",
      updated_at: "2026-07-26T09:24:48.000Z",
      returned_at: null,
    });
  });

  it.each([
    ["unknown loan field", loanList([sampleLoan({ secret: "x" })])],
    ["unknown pagination field", { loans: [sampleLoan()], pagination: { page: 1, per_page: 100, total: 1, total_pages: 1, extra: 1 } }],
    ["due_at not after started_at", loanList([sampleLoan({ due_at: "2026-07-24T17:27:14Z" })])],
    ["invalid status", loanList([sampleLoan({ status: "PENDING" })])],
    ["page mismatch", loanList([sampleLoan()], { page: 2, per_page: 100, total: 1, total_pages: 1 })],
    ["patron mismatch", loanList([sampleLoan({ patron_id: 99 })])],
    ["malformed naive timestamp", loanList([sampleLoan({ started_at: "2026-02-30 00:00:00" })])],
    ["malformed JSON", "{broken"],
    ["non-json content type", new Response(JSON.stringify(loanList()), { status: 200, headers: { "Content-Type": "text/plain" } })],
  ])("rejects %s", async (_label, body) => {
    const response = body instanceof Response
      ? body
      : typeof body === "string"
        ? new Response(body, { status: 200, headers: { "Content-Type": "application/json" } })
        : json(body);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    await expect(setup().client.listPatronDigitalLoans(loanCommand)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
    });
  });
});

describe("listPatronDigitalLoans errors and OAuth refresh", () => {
  it.each([
    [400, "INVALID_INPUT", false],
    [403, "SERVICE_ACCOUNT_NOT_AUTHORIZED", false],
    [500, "INTERNAL_ERROR", true],
    [503, "DIGITAL_CIRCULATION_UNAVAILABLE", true],
  ] as const)("maps HTTP %i %s", async (status, code, retryable) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: { code, message: "Safe." } }, status));
    await expect(setup().client.listPatronDigitalLoans(loanCommand)).resolves.toEqual({
      ok: false,
      httpStatus: status,
      code,
      message: "Safe.",
      retryable,
    });
  });

  it("clears the token and retries once after 401", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Expired." } }, 401))
      .mockResolvedValueOnce(json(loanList()));
    const { client, tokenClient } = setup();
    tokenClient.getServiceAccessToken
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    await expect(client.listPatronDigitalLoans(loanCommand)).resolves.toMatchObject({ ok: true });
    expect(tokenClient.clearServiceAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails closed after a second 401", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Expired." } }, 401))
      .mockResolvedValueOnce(new Response("denied", { status: 401 }));
    await expect(setup().client.listPatronDigitalLoans(loanCommand)).resolves.toEqual({
      ok: false,
      httpStatus: 401,
      code: "AUTHENTICATION_REQUIRED",
      message: "Koha authentication was rejected.",
      retryable: false,
    });
  });

  it.each([
    new TypeError("offline"),
    new DOMException("timed out", "TimeoutError"),
  ])("normalizes transport failure", async (error) => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(error);
    await expect(setup().client.listPatronDigitalLoans(loanCommand)).resolves.toMatchObject({
      ok: false,
      code: "NETWORK_ERROR",
      retryable: true,
    });
  });

  it("never logs tokens or secrets", async () => {
    const log = vi.mocked(console.info);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("transport-secret"));
    await setup().client.listPatronDigitalLoans(loanCommand);
    const output = JSON.stringify(log.mock.calls);
    expect(output).toContain(loanCommand.correlationId);
    expect(output).not.toContain("service-token");
    expect(output).not.toContain("transport-secret");
  });
});

const returnCommand = {
  loanId: 1,
  patronId: 50,
  portalRequestId: "3e5e9b3c-6e6d-4219-ab4c-71a316c663b1",
  expectedRowVersion: 1,
  correlationId: "85081fac-0e50-48b1-ba96-fe2871974ae2",
};

function returnSuccess(overrides: Record<string, unknown> = {}) {
  const loanOverrides = (overrides.loan as Record<string, unknown> | undefined) ?? {};
  const { loan: _loan, ...top } = overrides;
  return {
    loan: sampleLoan({
      status: "RETURNED",
      returned_at: "2026-07-26T12:00:00.000Z",
      row_version: 2,
      updated_at: "2026-07-26T12:00:00.000Z",
      ...loanOverrides,
    }),
    idempotent_replay: false,
    correlation_id: returnCommand.correlationId,
    ...top,
  };
}

describe("returnLoan request construction", () => {
  it("POSTs the exact wire contract to the configured return path", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(returnSuccess()));
    const { client, tokenClient } = setup();
    await expect(client.returnLoan(returnCommand)).resolves.toMatchObject({ ok: true });
    expect(tokenClient.getServiceAccessToken).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://koha.test/api/v1/contrib/jzl-digital-circulation/loans/1/return");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer service-token",
      "Content-Type": "application/json",
      "X-Correlation-ID": returnCommand.correlationId,
    });
    expect(init?.headers).not.toHaveProperty("Cookie");
    expect(JSON.parse(String(init?.body))).toEqual({
      patron_id: 50,
      portal_request_id: returnCommand.portalRequestId,
      expected_row_version: 1,
    });
  });

  it.each([
    ["zero loan", { ...returnCommand, loanId: 0 }],
    ["malformed portal request", { ...returnCommand, portalRequestId: "nope" }],
    ["extra field", { ...returnCommand, actorId: 53 }],
  ])("rejects %s before network access", async (_label, invalid) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { client, tokenClient } = setup();
    await expect(client.returnLoan(invalid as typeof returnCommand)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_INPUT",
      httpStatus: null,
    });
    expect(tokenClient.getServiceAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("returnLoan success and errors", () => {
  it("accepts a strict RETURNED envelope and normalizes timestamps", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(returnSuccess({
      loan: {
        started_at: "2026-07-24 17:27:14",
        due_at: "2026-08-07 17:27:14",
        returned_at: "2026-07-26 12:00:00",
        created_at: "2026-07-24 17:27:14",
        updated_at: "2026-07-26 12:00:00",
      },
    })));
    const result = await setup().client.returnLoan(returnCommand);
    expect(result).toMatchObject({ ok: true, httpStatus: 200 });
    if (!result.ok) throw new Error("expected success");
    expect(result.response.loan).toMatchObject({
      status: "RETURNED",
      returned_at: "2026-07-26T12:00:00.000Z",
      row_version: 2,
    });
  });

  it("rejects ACTIVE success payloads", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(returnSuccess({ loan: { status: "ACTIVE", returned_at: null } })));
    await expect(setup().client.returnLoan(returnCommand)).resolves.toMatchObject({
      ok: false,
      code: "INVALID_UPSTREAM_RESPONSE",
    });
  });

  it.each([
    [400, "INVALID_INPUT", false],
    [401, "AUTHENTICATION_REQUIRED", false],
    [403, "SERVICE_ACCOUNT_NOT_AUTHORIZED", false],
    [404, "LOAN_NOT_FOUND", false],
    [409, "LOAN_CORRELATION_MISMATCH", false],
    [409, "VERSION_CONFLICT", false],
    [409, "LOAN_NOT_RETURNABLE", false],
    [500, "INTERNAL_ERROR", true],
    [503, "DIGITAL_CIRCULATION_UNAVAILABLE", true],
  ] as const)("maps HTTP %i %s", async (status, code, retryable) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: { code, message: "Safe." } }, status));
    await expect(setup().client.returnLoan(returnCommand)).resolves.toEqual({
      ok: false,
      httpStatus: status,
      code,
      message: status === 401 ? "Koha authentication was rejected." : "Safe.",
      retryable,
    });
  });

  it("clears the token and retries once after 401", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Expired." } }, 401))
      .mockResolvedValueOnce(json(returnSuccess()));
    const { client, tokenClient } = setup();
    tokenClient.getServiceAccessToken
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    await expect(client.returnLoan(returnCommand)).resolves.toMatchObject({ ok: true });
    expect(tokenClient.clearServiceAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("normalizes transport failures as NETWORK_ERROR", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await expect(setup().client.returnLoan(returnCommand)).resolves.toMatchObject({
      ok: false,
      code: "NETWORK_ERROR",
      retryable: true,
    });
  });
});
