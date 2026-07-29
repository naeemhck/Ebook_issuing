import { z } from "zod";
import type {
  KohaDigitalRequestErrorCode,
  KohaDigitalRequestResult,
  KohaDigitalRequestOutcome,
} from "../koha/kohaTypes.js";

const uuid = z.string().uuid();
const positiveSafeInteger = z.number()
  .refine(Number.isSafeInteger, "must be a safe integer")
  .refine(value => value > 0, "must be positive");

const commandSchema = z.object({
  patronId: positiveSafeInteger,
  ebookId: uuid,
  portalRequestId: uuid,
  idempotencyKey: uuid,
  correlationId: uuid,
}).strict();

const pluginSuccessSchema = z.object({
  ok: z.literal(true),
  httpStatus: z.union([z.literal(200), z.literal(201)]),
  outcome: z.enum(["CREATED", "IDEMPOTENT_REPLAY", "DUPLICATE_PENDING"]),
  response: z.object({
    request: z.object({
      request_id: positiveSafeInteger,
      portal_request_id: uuid,
      patron_id: positiveSafeInteger,
      biblio_id: positiveSafeInteger,
      status: z.literal("PENDING"),
      requested_at: z.string().refine(
        value => !Number.isNaN(Date.parse(value)),
        "must be a timestamp",
      ),
      row_version: positiveSafeInteger,
    }),
    idempotent_replay: z.boolean(),
    duplicate_pending: z.boolean(),
    correlation_id: uuid,
  }),
});

export interface KohaBackedRequestCommand {
  patronId: number;
  ebookId: string;
  portalRequestId: string;
  idempotencyKey: string;
  correlationId: string;
}

export interface PortalEbookMapping {
  ebookId: string;
  biblioId: number;
  valid: boolean;
}

export interface PortalRequestShadow {
  id: string;
  kohaPatronId: number;
  ebookId: string;
  status: "PENDING";
  requestedAt: Date;
  patronCardnumberSnapshot: string;
  patronNameSnapshot: string | null;
  patronCategoryCodeSnapshot: string | null;
  departmentSnapshot: string | null;
  branchCodeSnapshot: string | null;
  issueId: null;
  approvedAt: null;
  approvedBy: null;
  rejectedAt: null;
  rejectedBy: null;
  rejectionReason: null;
  expiresAt: null;
  issue: null;
  ebook: {
    id: string;
    kohaBiblioId: number;
    titleCache: string | null;
    authorCache: string | null;
  };
}

export interface KohaBackedRequestPlugin {
  createRequest(command: {
    patronId: number;
    biblioId: number;
    portalRequestId: string;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<KohaDigitalRequestResult>;
}

export interface EbookMappingResolver {
  resolve(ebookId: string): Promise<PortalEbookMapping | null>;
}

export interface LocalRequestShadowRepository {
  findByPortalRequestId(portalRequestId: string): Promise<PortalRequestShadow | null>;
  findPendingByPatronAndEbook(
    patronId: number,
    ebookId: string,
  ): Promise<PortalRequestShadow | null>;
  createPending(input: {
    portalRequestId: string;
    patronId: number;
    ebookId: string;
    requestedAt: Date;
  }): Promise<PortalRequestShadow>;
  isUniqueConstraintError(error: unknown): boolean;
}

export interface SafeRequestLogger {
  info(event: string, fields: Readonly<Record<string, string | number | boolean>>): void;
}

export interface AuthoritativePluginRequest {
  requestId: number;
  portalRequestId: string;
  patronId: number;
  biblioId: number;
  status: "PENDING";
  requestedAt: string;
  rowVersion: number;
}

export type KohaBackedRequestErrorCode =
  | "PLUGIN_REQUESTS_DISABLED"
  | "INVALID_INPUT"
  | "EBOOK_NOT_FOUND"
  | "INVALID_MAPPING"
  | "AUTHENTICATION_REQUIRED"
  | "SERVICE_ACCOUNT_NOT_AUTHORIZED"
  | "PATRON_NOT_FOUND"
  | "BIBLIO_NOT_FOUND"
  | "CONTENT_NOT_ELIGIBLE"
  | "IDEMPOTENCY_CONFLICT"
  | "DIGITAL_CIRCULATION_UNAVAILABLE"
  | "LOCAL_RECONCILIATION_FAILED"
  | "INVALID_UPSTREAM_RESPONSE"
  | "INTERNAL_ERROR";

export type KohaBackedRequestResult =
  | {
      ok: true;
      outcome: KohaDigitalRequestOutcome;
      pluginRequest: AuthoritativePluginRequest;
      localRequest: PortalRequestShadow;
      correlationId: string;
      localShadowRepaired: boolean;
    }
  | {
      ok: false;
      code: KohaBackedRequestErrorCode;
      retryable: boolean;
      correlationId?: string;
      authoritativeRequest?: Pick<AuthoritativePluginRequest, "requestId" | "portalRequestId">;
    };

interface Dependencies {
  enabled: boolean;
  plugin: KohaBackedRequestPlugin;
  mappingResolver: EbookMappingResolver;
  localRequests: LocalRequestShadowRepository;
  logger?: SafeRequestLogger;
}

const pluginErrorMap: Readonly<
  Partial<Record<KohaDigitalRequestErrorCode, KohaBackedRequestErrorCode>>
> = {
  AUTHENTICATION_REQUIRED: "AUTHENTICATION_REQUIRED",
  SERVICE_ACCOUNT_NOT_AUTHORIZED: "SERVICE_ACCOUNT_NOT_AUTHORIZED",
  PATRON_NOT_FOUND: "PATRON_NOT_FOUND",
  BIBLIO_NOT_FOUND: "BIBLIO_NOT_FOUND",
  CONTENT_NOT_ELIGIBLE: "CONTENT_NOT_ELIGIBLE",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  DIGITAL_CIRCULATION_UNAVAILABLE: "DIGITAL_CIRCULATION_UNAVAILABLE",
  INTERNAL_ERROR: "INTERNAL_ERROR",
  INVALID_UPSTREAM_RESPONSE: "INVALID_UPSTREAM_RESPONSE",
  NETWORK_ERROR: "DIGITAL_CIRCULATION_UNAVAILABLE",
};

function failure(
  code: KohaBackedRequestErrorCode,
  retryable: boolean,
  correlationId?: string,
  authoritativeRequest?: Pick<AuthoritativePluginRequest, "requestId" | "portalRequestId">,
): KohaBackedRequestResult {
  return {
    ok: false,
    code,
    retryable,
    ...(correlationId ? { correlationId } : {}),
    ...(authoritativeRequest ? { authoritativeRequest } : {}),
  };
}

function normalizePluginRequest(result: Extract<KohaDigitalRequestResult, { ok: true }>) {
  const request = result.response.request;
  return {
    requestId: request.request_id,
    portalRequestId: request.portal_request_id,
    patronId: request.patron_id,
    biblioId: request.biblio_id,
    status: request.status,
    requestedAt: request.requested_at,
    rowVersion: request.row_version,
  } satisfies AuthoritativePluginRequest;
}

export class KohaBackedEbookRequestService {
  constructor(private readonly dependencies: Dependencies) {}

  async createRequest(command: KohaBackedRequestCommand): Promise<KohaBackedRequestResult> {
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) return failure("INVALID_INPUT", false);

    const valid: KohaBackedRequestCommand = {
      patronId: parsed.data.patronId!,
      ebookId: parsed.data.ebookId!,
      portalRequestId: parsed.data.portalRequestId!,
      idempotencyKey: parsed.data.idempotencyKey!,
      correlationId: parsed.data.correlationId!,
    };
    if (!this.dependencies.enabled) {
      this.log("KOHA_BACKED_REQUEST_DISABLED", valid, { code: "PLUGIN_REQUESTS_DISABLED" });
      return failure("PLUGIN_REQUESTS_DISABLED", false, valid.correlationId);
    }

    let mapping: PortalEbookMapping | null;
    try {
      mapping = await this.dependencies.mappingResolver.resolve(valid.ebookId);
    } catch {
      this.log("KOHA_BACKED_REQUEST_FAILED", valid, { code: "INTERNAL_ERROR" });
      return failure("INTERNAL_ERROR", false, valid.correlationId);
    }
    if (!mapping) return failure("EBOOK_NOT_FOUND", false, valid.correlationId);
    if (
      !mapping.valid
      || mapping.ebookId !== valid.ebookId
      || !Number.isSafeInteger(mapping.biblioId)
      || mapping.biblioId <= 0
    ) {
      return failure("INVALID_MAPPING", false, valid.correlationId);
    }

    let dependencyResult: unknown;
    try {
      dependencyResult = await this.dependencies.plugin.createRequest({
        patronId: valid.patronId,
        biblioId: mapping.biblioId,
        portalRequestId: valid.portalRequestId,
        idempotencyKey: valid.idempotencyKey,
        correlationId: valid.correlationId,
      });
    } catch {
      this.log("KOHA_BACKED_REQUEST_FAILED", valid, {
        biblioId: mapping.biblioId,
        code: "INTERNAL_ERROR",
      });
      return failure("INTERNAL_ERROR", false, valid.correlationId);
    }

    if (
      dependencyResult === null
      || typeof dependencyResult !== "object"
      || !("ok" in dependencyResult)
      || typeof dependencyResult.ok !== "boolean"
    ) {
      return failure("INTERNAL_ERROR", false, valid.correlationId);
    }
    const pluginResult = dependencyResult as KohaDigitalRequestResult;
    if (pluginResult.ok === false) {
      const code = pluginErrorMap[pluginResult.code] ?? "INVALID_UPSTREAM_RESPONSE";
      const retryable = code === "DIGITAL_CIRCULATION_UNAVAILABLE"
        || (code === "INTERNAL_ERROR" && pluginResult.retryable);
      this.log("KOHA_BACKED_REQUEST_FAILED", valid, {
        biblioId: mapping.biblioId,
        code,
      });
      return failure(code, retryable, valid.correlationId);
    }

    if (!pluginSuccessSchema.safeParse(pluginResult).success) {
      return failure("INVALID_UPSTREAM_RESPONSE", false, valid.correlationId);
    }
    const authoritative = normalizePluginRequest(pluginResult);
    const authoritativePortalIdIsValid = authoritative.portalRequestId === valid.portalRequestId
      || pluginResult.outcome === "DUPLICATE_PENDING";
    if (
      authoritative.patronId !== valid.patronId
      || authoritative.biblioId !== mapping.biblioId
      || pluginResult.response.correlation_id !== valid.correlationId
      || !authoritativePortalIdIsValid
    ) {
      return failure("INVALID_UPSTREAM_RESPONSE", false, valid.correlationId);
    }

    try {
      const reconciled = await this.reconcile(
        authoritative,
        valid.ebookId,
        pluginResult.outcome,
      );
      this.log("KOHA_BACKED_REQUEST_RECONCILED", valid, {
        authoritativePortalRequestId: authoritative.portalRequestId,
        biblioId: authoritative.biblioId,
        pluginRequestId: authoritative.requestId,
        outcome: pluginResult.outcome,
        localShadowRepaired: reconciled.repaired,
      });
      return {
        ok: true,
        outcome: pluginResult.outcome,
        pluginRequest: authoritative,
        localRequest: reconciled.local,
        correlationId: valid.correlationId,
        localShadowRepaired: reconciled.repaired,
      };
    } catch {
      this.log("KOHA_BACKED_REQUEST_RECONCILIATION_FAILED", valid, {
        authoritativePortalRequestId: authoritative.portalRequestId,
        biblioId: authoritative.biblioId,
        pluginRequestId: authoritative.requestId,
        outcome: pluginResult.outcome,
      });
      return failure(
        "LOCAL_RECONCILIATION_FAILED",
        true,
        valid.correlationId,
        {
          requestId: authoritative.requestId,
          portalRequestId: authoritative.portalRequestId,
        },
      );
    }
  }

  private async reconcile(
    authoritative: AuthoritativePluginRequest,
    ebookId: string,
    outcome: KohaDigitalRequestOutcome,
  ) {
    const existing = await this.dependencies.localRequests.findByPortalRequestId(
      authoritative.portalRequestId,
    );
    if (existing) {
      this.assertCompatible(existing, authoritative, ebookId);
      return { local: existing, repaired: false };
    }

    // A pending request for the same patron/title is not proof that it is this
    // authoritative request.  The plugin's portal_request_id is the binding
    // identity.  Reusing an older pending row here strands the newly-created
    // Koha request without its local shadow and later loan synchronization
    // must fail closed.  Create the exact authoritative shadow instead.
    try {
      const created = await this.dependencies.localRequests.createPending({
        portalRequestId: authoritative.portalRequestId,
        patronId: authoritative.patronId,
        ebookId,
        requestedAt: new Date(authoritative.requestedAt),
      });
      this.assertCompatible(created, authoritative, ebookId);
      return { local: created, repaired: outcome !== "CREATED" };
    } catch (error) {
      if (!this.dependencies.localRequests.isUniqueConstraintError(error)) throw error;
      const winner = await this.dependencies.localRequests.findByPortalRequestId(
        authoritative.portalRequestId,
      );
      if (!winner) throw error;
      this.assertCompatible(winner, authoritative, ebookId);
      return { local: winner, repaired: false };
    }
  }

  private assertCompatible(
    local: PortalRequestShadow,
    authoritative: AuthoritativePluginRequest,
    ebookId: string,
  ) {
    if (
      local.id !== authoritative.portalRequestId
      || local.kohaPatronId !== authoritative.patronId
      || local.ebookId !== ebookId
      || local.status !== "PENDING"
      || local.issueId !== null
      || local.ebook.kohaBiblioId !== authoritative.biblioId
    ) {
      throw new Error("Local request shadow conflicts with the authoritative request.");
    }
  }

  private log(
    event: string,
    command: KohaBackedRequestCommand,
    fields: Readonly<Record<string, string | number | boolean>>,
  ) {
    this.dependencies.logger?.info(event, {
      correlationId: command.correlationId,
      attemptedPortalRequestId: command.portalRequestId,
      patronId: command.patronId,
      ...fields,
    });
  }
}
