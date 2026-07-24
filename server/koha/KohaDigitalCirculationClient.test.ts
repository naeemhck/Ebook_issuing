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
  kohaDigitalCirculationRequestPath: "/contrib/jzl-digital-circulation/requests",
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
      requested_at: "2026-07-23T12:00:00Z",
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
  it("permits the client only through the intentional request factory boundary", () => {
    const server = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");
    const service = readFileSync(new URL("../services/ebookRequestService.ts", import.meta.url), "utf8");
    const route = readFileSync(new URL("../routes/ebookRequestRoute.ts", import.meta.url), "utf8");
    const factory = readFileSync(new URL("../services/kohaBackedEbookRequestFactory.ts", import.meta.url), "utf8");
    expect(server).toContain('app.post("/api/ebook-requests",requirePatron,createRequest)');
    expect(server).toContain("requestLegacy:requestEbook");
    expect(server).not.toContain("KohaDigitalCirculationClient");
    expect(service).not.toContain("KohaDigitalCirculationClient");
    expect(route).not.toContain("KohaDigitalCirculationClient");
    expect(factory).toContain("new KohaDigitalCirculationClient");
  });
});
