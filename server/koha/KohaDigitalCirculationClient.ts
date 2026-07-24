import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { KohaClient } from "./KohaClient.js";
import type {
  KohaDigitalRequestCommand,
  KohaDigitalRequestErrorCode,
  KohaDigitalRequestResponse,
  KohaDigitalRequestResult,
} from "./kohaTypes.js";

const uuid = z.string().uuid();
const positiveSafeInteger = z.number()
  .refine(Number.isSafeInteger, "must be a safe integer")
  .refine(value => value > 0, "must be positive");

const commandSchema = z.object({
  portalRequestId: uuid,
  patronId: positiveSafeInteger,
  biblioId: positiveSafeInteger,
  idempotencyKey: uuid,
  correlationId: uuid,
}).strict();

const successSchema = z.object({
  request: z.object({
    request_id: positiveSafeInteger,
    portal_request_id: uuid,
    patron_id: positiveSafeInteger,
    biblio_id: positiveSafeInteger,
    status: z.literal("PENDING"),
    requested_at: z.string().trim().min(1).refine(value => !Number.isNaN(Date.parse(value)), "must be a valid timestamp"),
    row_version: positiveSafeInteger,
  }),
  idempotent_replay: z.boolean(),
  duplicate_pending: z.boolean(),
  correlation_id: uuid,
});

const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().trim().min(1),
  }),
});

const errorStatus = {
  INVALID_INPUT: 400,
  INVALID_IDEMPOTENCY_KEY: 400,
  AUTHENTICATION_REQUIRED: 401,
  SERVICE_ACCOUNT_NOT_AUTHORIZED: 403,
  PATRON_NOT_FOUND: 404,
  BIBLIO_NOT_FOUND: 404,
  CONTENT_NOT_ELIGIBLE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INTERNAL_ERROR: 500,
  DIGITAL_CIRCULATION_UNAVAILABLE: 503,
} as const satisfies Record<string, number>;

type UpstreamErrorCode = keyof typeof errorStatus;
type TokenClient = Pick<KohaClient, "getServiceAccessToken" | "clearServiceAccessToken">;

function failure(
  code: KohaDigitalRequestErrorCode,
  message: string,
  httpStatus: number | null,
  retryable = false,
): KohaDigitalRequestResult {
  return { ok: false, httpStatus, code, message, retryable };
}

function safeLog(
  command: KohaDigitalRequestCommand,
  httpStatus: number | null,
  code: string,
  retryCount: number,
) {
  console.info("KOHA_DIGITAL_REQUEST_RESULT", {
    correlationId: command.correlationId,
    portalRequestId: command.portalRequestId,
    patronId: command.patronId,
    biblioId: command.biblioId,
    httpStatus,
    code,
    retryCount,
  });
}

export class KohaDigitalCirculationClient {
  constructor(
    private readonly config: AppConfig,
    private readonly client: TokenClient,
  ) {}

  async createRequest(command: KohaDigitalRequestCommand): Promise<KohaDigitalRequestResult> {
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) {
      const commandIsRecord = command !== null && typeof command === "object" && !Array.isArray(command);
      const idempotencyValid = uuid.safeParse(
        commandIsRecord
          ? (command as Partial<KohaDigitalRequestCommand>).idempotencyKey
          : undefined,
      ).success;
      return failure(
        !commandIsRecord || idempotencyValid ? "INVALID_INPUT" : "INVALID_IDEMPOTENCY_KEY",
        !commandIsRecord || idempotencyValid ? "The digital request command is invalid." : "The idempotency key is invalid.",
        null,
      );
    }

    const valid: KohaDigitalRequestCommand = {
      portalRequestId: parsed.data.portalRequestId!,
      patronId: parsed.data.patronId!,
      biblioId: parsed.data.biblioId!,
      idempotencyKey: parsed.data.idempotencyKey!,
      correlationId: parsed.data.correlationId!,
    };
    const body = JSON.stringify({
      portal_request_id: valid.portalRequestId,
      patron_id: valid.patronId,
      biblio_id: valid.biblioId,
    });
    return this.send(valid, body, 0);
  }

  private async send(
    command: KohaDigitalRequestCommand,
    body: string,
    retryCount: 0 | 1,
  ): Promise<KohaDigitalRequestResult> {
    let response: Response;
    try {
      const token = await this.client.getServiceAccessToken();
      response = await fetch(
        `${this.config.kohaApiUrl}${this.config.kohaDigitalCirculationRequestPath}`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "Idempotency-Key": command.idempotencyKey,
            "X-Correlation-ID": command.correlationId,
          },
          body,
          signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
        },
      );
    } catch {
      const result = failure("NETWORK_ERROR", "The Koha digital circulation service is unavailable.", null, true);
      safeLog(command, null, "NETWORK_ERROR", retryCount);
      return result;
    }

    if (response.status === 401 && retryCount === 0) {
      this.client.clearServiceAccessToken();
      return this.send(command, body, 1);
    }

    const raw = await this.parseJson(response);
    const result = response.status === 200 || response.status === 201
      ? this.parseSuccess(response.status, raw, command)
      : this.parseError(response.status, raw);
    safeLog(command, response.status, "outcome" in result ? result.outcome : result.code, retryCount);
    return result;
  }

  private async parseJson(response: Response): Promise<unknown> {
    try {
      const text = await response.text();
      return text.trim() ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  }

  private parseSuccess(
    httpStatus: 200 | 201,
    raw: unknown,
    command: KohaDigitalRequestCommand,
  ): KohaDigitalRequestResult {
    const parsed = successSchema.safeParse(raw);
    if (!parsed.success) return this.invalidResponse(httpStatus);
    const response: KohaDigitalRequestResponse = {
      request: {
        request_id: parsed.data.request!.request_id!,
        portal_request_id: parsed.data.request!.portal_request_id!,
        patron_id: parsed.data.request!.patron_id!,
        biblio_id: parsed.data.request!.biblio_id!,
        status: parsed.data.request!.status!,
        requested_at: parsed.data.request!.requested_at!,
        row_version: parsed.data.request!.row_version!,
      },
      idempotent_replay: parsed.data.idempotent_replay!,
      duplicate_pending: parsed.data.duplicate_pending!,
      correlation_id: parsed.data.correlation_id!,
    };
    if (
      (response.request.portal_request_id !== command.portalRequestId && !response.duplicate_pending)
      || response.request.patron_id !== command.patronId
      || response.request.biblio_id !== command.biblioId
      || response.correlation_id !== command.correlationId
      || (response.idempotent_replay && response.duplicate_pending)
    ) {
      return this.invalidResponse(httpStatus);
    }
    if (httpStatus === 201 && !response.idempotent_replay && !response.duplicate_pending) {
      return { ok: true, httpStatus, outcome: "CREATED", response };
    }
    if (httpStatus === 200 && response.idempotent_replay && !response.duplicate_pending) {
      return { ok: true, httpStatus, outcome: "IDEMPOTENT_REPLAY", response };
    }
    if (httpStatus === 200 && !response.idempotent_replay && response.duplicate_pending) {
      return { ok: true, httpStatus, outcome: "DUPLICATE_PENDING", response };
    }
    return this.invalidResponse(httpStatus);
  }

  private parseError(httpStatus: number, raw: unknown): KohaDigitalRequestResult {
    if (httpStatus === 401) {
      return failure("AUTHENTICATION_REQUIRED", "Koha authentication was rejected.", httpStatus);
    }
    const parsed = errorEnvelopeSchema.safeParse(raw);
    if (!parsed.success) return this.invalidResponse(httpStatus);
    const code = parsed.data.error.code as UpstreamErrorCode;
    if (!(code in errorStatus) || errorStatus[code] !== httpStatus) {
      return this.invalidResponse(httpStatus);
    }
    return failure(
      code,
      parsed.data.error.message,
      httpStatus,
      code === "DIGITAL_CIRCULATION_UNAVAILABLE" || code === "INTERNAL_ERROR",
    );
  }

  private invalidResponse(httpStatus: number): KohaDigitalRequestResult {
    return failure(
      "INVALID_UPSTREAM_RESPONSE",
      "Koha returned an invalid digital circulation response.",
      httpStatus,
    );
  }
}
