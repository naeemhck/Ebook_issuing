import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { KohaClient } from "./KohaClient.js";
import {
  DigitalCirculationTimestampError,
  normalizeDigitalCirculationTimestamp,
} from "./digitalCirculationTimestamps.js";
import type {
  KohaDigitalLoanListCommand,
  KohaDigitalLoanListErrorCode,
  KohaDigitalLoanListResponse,
  KohaDigitalLoanListResult,
  KohaDigitalLoanReturnCommand,
  KohaDigitalLoanReturnErrorCode,
  KohaDigitalLoanReturnResponse,
  KohaDigitalLoanReturnResult,
  KohaDigitalLoanRenewCommand,
  KohaDigitalLoanRenewResult,
  KohaDigitalLoanExpiryResult,
  KohaDigitalRequestCommand,
  KohaDigitalRequestErrorCode,
  KohaDigitalRequestResponse,
  KohaDigitalRequestResult,
  KohaDigitalRequestListCommand,
  KohaDigitalRequestListItem,
  KohaDigitalRequestListResult,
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
    requested_at: z.string().trim().min(1).transform((value, ctx) => {
      try {
        return normalizeDigitalCirculationTimestamp(value);
      } catch (error) {
        if (!(error instanceof DigitalCirculationTimestampError)) throw error;
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be a valid timestamp" });
        return z.NEVER;
      }
    }),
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
}).strict();

const timestamp = z.string().trim().min(1).transform((value, ctx) => {
  try {
    return normalizeDigitalCirculationTimestamp(value);
  } catch (error) {
    if (!(error instanceof DigitalCirculationTimestampError)) throw error;
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be a valid timestamp" });
    return z.NEVER;
  }
});
const nullableTimestamp = z.union([
  z.null(),
  z.string().trim().min(1).transform((value, ctx) => {
    try {
      return normalizeDigitalCirculationTimestamp(value);
    } catch (error) {
      if (!(error instanceof DigitalCirculationTimestampError)) throw error;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be a valid timestamp" });
      return z.NEVER;
    }
  }),
]);
const nonnegativeSafeInteger = z.number()
  .refine(Number.isSafeInteger, "must be a safe integer")
  .refine(value => value >= 0, "must be nonnegative");

const loanListCommandSchema = z.object({
  patronId: positiveSafeInteger,
  page: positiveSafeInteger,
  perPage: positiveSafeInteger.refine(value => value <= 100, "must be at most 100"),
  correlationId: uuid,
}).strict();

const loanSchema = z.object({
  loan_id: positiveSafeInteger,
  request_id: positiveSafeInteger,
  portal_request_id: uuid,
  patron_id: positiveSafeInteger,
  biblio_id: positiveSafeInteger,
  status: z.enum(["ACTIVE", "RENEWAL_PENDING", "RETURNED", "EXPIRED", "REVOKED"]),
  started_at: timestamp,
  due_at: timestamp,
  returned_at: nullableTimestamp,
  revoked_at: nullableTimestamp,
  expired_at: nullableTimestamp,
  renewal_count: nonnegativeSafeInteger,
  row_version: positiveSafeInteger,
  created_at: timestamp,
  updated_at: timestamp,
}).strict().superRefine((loan, ctx) => {
  if (Date.parse(loan.due_at) <= Date.parse(loan.started_at)) {
    ctx.addIssue({ code: "custom", message: "due_at must be later than started_at", path: ["due_at"] });
  }
});

const loanListResponseSchema = z.object({
  loans: z.array(loanSchema),
  pagination: z.object({
    page: positiveSafeInteger,
    per_page: positiveSafeInteger,
    total: nonnegativeSafeInteger,
    total_pages: nonnegativeSafeInteger,
  }).strict(),
}).strict();

const requestListItemSchema = z.object({
  request_id: positiveSafeInteger,
  portal_request_id: uuid,
  patron_id: positiveSafeInteger,
  biblio_id: positiveSafeInteger,
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED"]),
  requested_at: timestamp,
  approved_at: nullableTimestamp.optional().default(null),
  rejected_at: nullableTimestamp.optional().default(null),
  expires_at: nullableTimestamp.optional().default(null),
  row_version: positiveSafeInteger,
  updated_at: timestamp,
}).passthrough();
const requestListResponseSchema = z.object({
  data: z.array(requestListItemSchema),
  pagination: loanListResponseSchema.shape.pagination,
}).strict();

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

const loanListErrorStatus = {
  INVALID_INPUT: 400,
  AUTHENTICATION_REQUIRED: 401,
  SERVICE_ACCOUNT_NOT_AUTHORIZED: 403,
  INTERNAL_ERROR: 500,
  DIGITAL_CIRCULATION_UNAVAILABLE: 503,
} as const satisfies Record<string, number>;

const loanReturnCommandSchema = z.object({
  loanId: positiveSafeInteger,
  patronId: positiveSafeInteger,
  portalRequestId: uuid,
  expectedRowVersion: positiveSafeInteger,
  correlationId: uuid,
}).strict();

const loanReturnResponseSchema = z.object({
  loan: loanSchema,
  idempotent_replay: z.boolean(),
  correlation_id: uuid,
}).strict();

const loanReturnErrorStatus = {
  INVALID_INPUT: 400,
  AUTHENTICATION_REQUIRED: 401,
  SERVICE_ACCOUNT_NOT_AUTHORIZED: 403,
  LOAN_NOT_FOUND: 404,
  LOAN_CORRELATION_MISMATCH: 409,
  VERSION_CONFLICT: 409,
  LOAN_NOT_RETURNABLE: 409,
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

  async listPatronDigitalLoans(command: KohaDigitalLoanListCommand): Promise<KohaDigitalLoanListResult> {
    const parsed = loanListCommandSchema.safeParse(command);
    if (!parsed.success) {
      return {
        ok: false,
        httpStatus: null,
        code: "INVALID_INPUT",
        message: "The digital loan list command is invalid.",
        retryable: false,
      };
    }
    if (this.config.useSimulatedKoha) {
      const { getSimulatedDigitalLoans, hasSimulatedDigitalLoanSource } = await import("./simulatedDigitalLoans.js");
      if (hasSimulatedDigitalLoanSource()) {
        const all = getSimulatedDigitalLoans(parsed.data.patronId!);
        const page = parsed.data.page!;
        const perPage = parsed.data.perPage!;
        const start = (page - 1) * perPage;
        const slice = all.slice(start, start + perPage);
        const total = all.length;
        const totalPages = Math.max(1, Math.ceil(total / perPage));
        return {
          ok: true,
          httpStatus: 200,
          response: {
            loans: slice,
            pagination: { page, per_page: perPage, total, total_pages: total === 0 ? 0 : totalPages },
          },
        };
      }
    }
    return this.sendLoanList({
      patronId: parsed.data.patronId!,
      page: parsed.data.page!,
      perPage: parsed.data.perPage!,
      correlationId: parsed.data.correlationId!,
    }, 0);
  }

  async listPatronDigitalRequests(command: KohaDigitalRequestListCommand): Promise<KohaDigitalRequestListResult> {
    const parsed = loanListCommandSchema.safeParse(command);
    if (!parsed.success) return { ok:false,httpStatus:null,code:"INVALID_INPUT",message:"The digital request list command is invalid.",retryable:false };
    return this.sendRequestList(command, 0);
  }

  async returnLoan(command: KohaDigitalLoanReturnCommand): Promise<KohaDigitalLoanReturnResult> {
    const parsed = loanReturnCommandSchema.safeParse(command);
    if (!parsed.success) {
      return {
        ok: false,
        httpStatus: null,
        code: "INVALID_INPUT",
        message: "The digital loan return command is invalid.",
        retryable: false,
      };
    }
    return this.sendLoanReturn({
      loanId: parsed.data.loanId!,
      patronId: parsed.data.patronId!,
      portalRequestId: parsed.data.portalRequestId!,
      expectedRowVersion: parsed.data.expectedRowVersion!,
      correlationId: parsed.data.correlationId!,
    }, 0);
  }

  async renewLoan(command: KohaDigitalLoanRenewCommand): Promise<KohaDigitalLoanRenewResult> {
    const parsed = loanReturnCommandSchema.safeParse(command);
    if (!parsed.success) {
      return { ok: false, httpStatus: null, code: "INVALID_INPUT", message: "The digital loan renewal command is invalid.", retryable: false };
    }
    return this.sendLoanRenew(command, 0);
  }

  async expireDigitalLoans(correlationId: string): Promise<KohaDigitalLoanExpiryResult> {
    if (!uuid.safeParse(correlationId).success) {
      return { ok: false, httpStatus: null, code: "INVALID_INPUT", message: "The expiry command is invalid.", retryable: false };
    }
    return this.sendExpiry(correlationId, 0);
  }

  async getLifecycleCapabilities(): Promise<{
    renewalsEnabled: boolean;
    automaticExpiryEnabled: boolean;
    renewalDays: number;
    maximumRenewals: number;
    expiryBatchSize: number;
  }> {
    const token = await this.client.getServiceAccessToken();
    const response = await fetch(`${this.config.kohaApiUrl}/contrib/jzl-digital-circulation/version`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
    });
    const raw = await this.parseJson(response);
    const parsed = z.object({
      lifecycle: z.object({
        renewals_enabled: z.boolean(),
        automatic_expiry_enabled: z.boolean(),
        renewal_days: z.number().int().min(1).max(365),
        maximum_renewals: z.number().int().min(0).max(100),
        expiry_batch_size: z.number().int().min(1).max(500),
      }),
    }).passthrough().safeParse(raw);
    if (!response.ok || !parsed.success) throw new Error("LIFECYCLE_CAPABILITIES_UNAVAILABLE");
    return {
      renewalsEnabled: parsed.data.lifecycle.renewals_enabled,
      automaticExpiryEnabled: parsed.data.lifecycle.automatic_expiry_enabled,
      renewalDays: parsed.data.lifecycle.renewal_days,
      maximumRenewals: parsed.data.lifecycle.maximum_renewals,
      expiryBatchSize: parsed.data.lifecycle.expiry_batch_size,
    };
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

  private async sendLoanList(
    command: KohaDigitalLoanListCommand,
    retryCount: 0 | 1,
  ): Promise<KohaDigitalLoanListResult> {
    const pathTemplate = this.config.kohaDigitalCirculationPatronLoansPath;
    const path = pathTemplate.replace("{patronId}", encodeURIComponent(String(command.patronId)));
    const url = new URL(`${this.config.kohaApiUrl}${path}`);
    url.searchParams.set("page", String(command.page));
    url.searchParams.set("per_page", String(command.perPage));

    let response: Response;
    try {
      const token = await this.client.getServiceAccessToken();
      response = await fetch(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "X-Correlation-ID": command.correlationId,
        },
        signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
      });
    } catch {
      console.info("KOHA_DIGITAL_LOAN_LIST_RESULT", {
        correlationId: command.correlationId,
        patronId: command.patronId,
        page: command.page,
        perPage: command.perPage,
        httpStatus: null,
        code: "NETWORK_ERROR",
        retryCount,
      });
      return {
        ok: false,
        httpStatus: null,
        code: "NETWORK_ERROR",
        message: "The Koha digital circulation service is unavailable.",
        retryable: true,
      };
    }

    if (response.status === 401 && retryCount === 0) {
      this.client.clearServiceAccessToken();
      return this.sendLoanList(command, 1);
    }

    if (response.status === 401) {
      const authFailure: KohaDigitalLoanListResult = {
        ok: false,
        httpStatus: 401,
        code: "AUTHENTICATION_REQUIRED",
        message: "Koha authentication was rejected.",
        retryable: false,
      };
      console.info("KOHA_DIGITAL_LOAN_LIST_RESULT", {
        correlationId: command.correlationId,
        patronId: command.patronId,
        page: command.page,
        perPage: command.perPage,
        httpStatus: 401,
        code: "AUTHENTICATION_REQUIRED",
        retryCount,
      });
      return authFailure;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      console.info("KOHA_DIGITAL_LOAN_LIST_RESULT", {
        correlationId: command.correlationId,
        patronId: command.patronId,
        page: command.page,
        perPage: command.perPage,
        httpStatus: response.status,
        code: "INVALID_UPSTREAM_RESPONSE",
        retryCount,
      });
      return this.invalidLoanListResponse(response.status);
    }

    const raw = await this.parseJson(response);
    const result = response.status === 200
      ? this.parseLoanListSuccess(raw, command)
      : this.parseLoanListError(response.status, raw);
    const resultCode = result.ok === true ? "OK" : result.code;
    console.info("KOHA_DIGITAL_LOAN_LIST_RESULT", {
      correlationId: command.correlationId,
      patronId: command.patronId,
      page: command.page,
      perPage: command.perPage,
      httpStatus: response.status,
      code: resultCode,
      retryCount,
    });
    return result;
  }

  private async sendRequestList(command: KohaDigitalRequestListCommand,retryCount:0|1):Promise<KohaDigitalRequestListResult>{
    const url=new URL(`${this.config.kohaApiUrl}${this.config.kohaDigitalCirculationRequestPath}`);
    url.searchParams.set("patron_id",String(command.patronId));
    url.searchParams.set("page",String(command.page));
    url.searchParams.set("per_page",String(command.perPage));
    url.searchParams.set("sort","request_id");
    url.searchParams.set("direction","desc");
    let response:Response;
    try{
      const token=await this.client.getServiceAccessToken();
      response=await fetch(url.toString(),{headers:{Accept:"application/json",Authorization:`Bearer ${token}`,"X-Correlation-ID":command.correlationId},signal:AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs)});
    }catch{return{ok:false,httpStatus:null,code:"NETWORK_ERROR",message:"The Koha digital circulation service is unavailable.",retryable:true};}
    if(response.status===401&&retryCount===0){this.client.clearServiceAccessToken();return this.sendRequestList(command,1);}
    const raw=await this.parseJson(response);
    if(response.status!==200){
      const parsed=errorEnvelopeSchema.safeParse(raw);
      const code=parsed.success?parsed.data.error.code:"INVALID_UPSTREAM_RESPONSE";
      const safeCode=(code in loanListErrorStatus?code:"INVALID_UPSTREAM_RESPONSE") as KohaDigitalLoanListErrorCode;
      return{ok:false,httpStatus:response.status,code:safeCode,message:"The authoritative request state is unavailable.",retryable:response.status>=500};
    }
    const parsed=requestListResponseSchema.safeParse(raw);
    if(!parsed.success||parsed.data.pagination.page!==command.page||parsed.data.pagination.per_page!==command.perPage||parsed.data.data.some(item=>item.patron_id!==command.patronId)){
      return{ok:false,httpStatus:200,code:"INVALID_UPSTREAM_RESPONSE",message:"Koha returned an invalid digital request response.",retryable:false};
    }
    return{ok:true,httpStatus:200,response:{requests:parsed.data.data as KohaDigitalRequestListItem[],pagination:{page:parsed.data.pagination.page!,per_page:parsed.data.pagination.per_page!,total:parsed.data.pagination.total!,total_pages:parsed.data.pagination.total_pages!}}};
  }

  private parseLoanListSuccess(
    raw: unknown,
    command: KohaDigitalLoanListCommand,
  ): KohaDigitalLoanListResult {
    const parsed = loanListResponseSchema.safeParse(raw);
    if (!parsed.success) return this.invalidLoanListResponse(200);
    const response = parsed.data as KohaDigitalLoanListResponse;
    if (
      response.pagination.page !== command.page
      || response.pagination.per_page !== command.perPage
      || response.loans.some(loan => loan.patron_id !== command.patronId)
    ) {
      return this.invalidLoanListResponse(200);
    }
    return { ok: true, httpStatus: 200, response };
  }

  private parseLoanListError(httpStatus: number, raw: unknown): KohaDigitalLoanListResult {
    if (httpStatus === 401) {
      return {
        ok: false,
        httpStatus,
        code: "AUTHENTICATION_REQUIRED",
        message: "Koha authentication was rejected.",
        retryable: false,
      };
    }
    const parsed = errorEnvelopeSchema.safeParse(raw);
    if (!parsed.success) return this.invalidLoanListResponse(httpStatus);
    const code = parsed.data.error.code as keyof typeof loanListErrorStatus;
    if (!(code in loanListErrorStatus) || loanListErrorStatus[code] !== httpStatus) {
      return this.invalidLoanListResponse(httpStatus);
    }
    return {
      ok: false,
      httpStatus,
      code: code as KohaDigitalLoanListErrorCode,
      message: parsed.data.error.message,
      retryable: code === "DIGITAL_CIRCULATION_UNAVAILABLE" || code === "INTERNAL_ERROR",
    };
  }

  private invalidLoanListResponse(httpStatus: number): KohaDigitalLoanListResult {
    return {
      ok: false,
      httpStatus,
      code: "INVALID_UPSTREAM_RESPONSE",
      message: "Koha returned an invalid digital circulation loan response.",
      retryable: false,
    };
  }

  private async sendLoanReturn(
    command: KohaDigitalLoanReturnCommand,
    retryCount: 0 | 1,
  ): Promise<KohaDigitalLoanReturnResult> {
    const pathTemplate = this.config.kohaDigitalCirculationLoanReturnPath;
    const path = pathTemplate.replace("{loanId}", encodeURIComponent(String(command.loanId)));
    const body = JSON.stringify({
      patron_id: command.patronId,
      portal_request_id: command.portalRequestId,
      expected_row_version: command.expectedRowVersion,
    });

    let response: Response;
    try {
      const token = await this.client.getServiceAccessToken();
      response = await fetch(`${this.config.kohaApiUrl}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Correlation-ID": command.correlationId,
        },
        body,
        signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
      });
    } catch {
      console.info("KOHA_DIGITAL_LOAN_RETURN_RESULT", {
        correlationId: command.correlationId,
        loanId: command.loanId,
        patronId: command.patronId,
        portalRequestId: command.portalRequestId,
        httpStatus: null,
        code: "NETWORK_ERROR",
        retryCount,
      });
      return {
        ok: false,
        httpStatus: null,
        code: "NETWORK_ERROR",
        message: "The Koha digital circulation service is unavailable.",
        retryable: true,
      };
    }

    if (response.status === 401 && retryCount === 0) {
      this.client.clearServiceAccessToken();
      return this.sendLoanReturn(command, 1);
    }

    const raw = await this.parseJson(response);
    const result = response.status === 200
      ? this.parseLoanReturnSuccess(raw, command)
      : this.parseLoanReturnError(response.status, raw);
    const resultCode = result.ok === true ? "OK" : result.code;
    console.info("KOHA_DIGITAL_LOAN_RETURN_RESULT", {
      correlationId: command.correlationId,
      loanId: command.loanId,
      patronId: command.patronId,
      portalRequestId: command.portalRequestId,
      httpStatus: response.status,
      code: resultCode,
      retryCount,
    });
    return result;
  }

  private parseLoanReturnSuccess(
    raw: unknown,
    command: KohaDigitalLoanReturnCommand,
  ): KohaDigitalLoanReturnResult {
    const parsed = loanReturnResponseSchema.safeParse(raw);
    if (!parsed.success) return this.invalidLoanReturnResponse(200);
    const response = parsed.data as KohaDigitalLoanReturnResponse;
    if (
      response.loan.loan_id !== command.loanId
      || response.loan.patron_id !== command.patronId
      || response.loan.portal_request_id !== command.portalRequestId
      || response.correlation_id !== command.correlationId
      || (response.loan.status !== "RETURNED" && response.loan.status !== "ACTIVE")
    ) {
      return this.invalidLoanReturnResponse(200);
    }
    if (response.loan.status !== "RETURNED") {
      return this.invalidLoanReturnResponse(200);
    }
    return { ok: true, httpStatus: 200, response };
  }

  private parseLoanReturnError(httpStatus: number, raw: unknown): KohaDigitalLoanReturnResult {
    if (httpStatus === 401) {
      return {
        ok: false,
        httpStatus,
        code: "AUTHENTICATION_REQUIRED",
        message: "Koha authentication was rejected.",
        retryable: false,
      };
    }
    const parsed = errorEnvelopeSchema.safeParse(raw);
    if (!parsed.success) return this.invalidLoanReturnResponse(httpStatus);
    const code = parsed.data.error.code as keyof typeof loanReturnErrorStatus;
    if (!(code in loanReturnErrorStatus) || loanReturnErrorStatus[code] !== httpStatus) {
      return this.invalidLoanReturnResponse(httpStatus);
    }
    return {
      ok: false,
      httpStatus,
      code: code as KohaDigitalLoanReturnErrorCode,
      message: parsed.data.error.message,
      retryable: code === "DIGITAL_CIRCULATION_UNAVAILABLE" || code === "INTERNAL_ERROR",
    };
  }

  private invalidLoanReturnResponse(httpStatus: number): KohaDigitalLoanReturnResult {
    return {
      ok: false,
      httpStatus,
      code: "INVALID_UPSTREAM_RESPONSE",
      message: "Koha returned an invalid digital circulation loan return response.",
      retryable: false,
    };
  }

  private async sendLoanRenew(
    command: KohaDigitalLoanRenewCommand,
    retryCount: 0 | 1,
  ): Promise<KohaDigitalLoanRenewResult> {
    const template = this.config.kohaDigitalCirculationLoanRenewPath
      ?? "/contrib/jzl-digital-circulation/loans/{loanId}/renew";
    const path = template.replace("{loanId}", encodeURIComponent(String(command.loanId)));
    let response: Response;
    try {
      const token = await this.client.getServiceAccessToken();
      response = await fetch(`${this.config.kohaApiUrl}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Correlation-ID": command.correlationId,
        },
        body: JSON.stringify({
          patron_id: command.patronId,
          portal_request_id: command.portalRequestId,
          expected_row_version: command.expectedRowVersion,
        }),
        signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
      });
    } catch {
      return { ok: false, httpStatus: null, code: "NETWORK_ERROR", message: "Digital circulation is temporarily unavailable.", retryable: true };
    }
    if (response.status === 401 && retryCount === 0) {
      this.client.clearServiceAccessToken();
      return this.sendLoanRenew(command, 1);
    }
    const raw = await this.parseJson(response);
    if (response.status === 200) {
      const parsed = loanReturnResponseSchema.safeParse(raw);
      if (!parsed.success
        || parsed.data.loan.loan_id !== command.loanId
        || parsed.data.loan.patron_id !== command.patronId
        || parsed.data.loan.portal_request_id !== command.portalRequestId
        || parsed.data.loan.status !== "ACTIVE"
        || parsed.data.correlation_id !== command.correlationId) {
        return { ok: false, httpStatus: 200, code: "INVALID_UPSTREAM_RESPONSE", message: "Koha returned an invalid renewal response.", retryable: false };
      }
      return { ok: true, httpStatus: 200, response: parsed.data as KohaDigitalLoanReturnResponse };
    }
    const envelope = errorEnvelopeSchema.safeParse(raw);
    const code = response.status === 401
      ? "AUTHENTICATION_REQUIRED"
      : envelope.success ? envelope.data.error.code : "INVALID_UPSTREAM_RESPONSE";
    const allowed = new Set([
      "AUTHENTICATION_REQUIRED", "SERVICE_ACCOUNT_NOT_AUTHORIZED", "LOAN_NOT_FOUND",
      "LOAN_CORRELATION_MISMATCH", "VERSION_CONFLICT", "RENEWALS_DISABLED",
      "LOAN_NOT_RENEWABLE", "MAXIMUM_RENEWALS_REACHED", "LOAN_PAST_DUE",
      "DIGITAL_CIRCULATION_UNAVAILABLE", "INTERNAL_ERROR",
    ]);
    const safeCode = allowed.has(code) ? code : "INVALID_UPSTREAM_RESPONSE";
    return {
      ok: false,
      httpStatus: response.status,
      code: safeCode as import("./kohaTypes.js").KohaDigitalLoanRenewErrorCode,
      message: safeCode === "INVALID_UPSTREAM_RESPONSE" ? "Koha returned an invalid renewal response." : "The digital loan could not be renewed.",
      retryable: safeCode === "DIGITAL_CIRCULATION_UNAVAILABLE" || safeCode === "INTERNAL_ERROR",
    };
  }

  private async sendExpiry(correlationId: string, retryCount: 0 | 1): Promise<KohaDigitalLoanExpiryResult> {
    const path = this.config.kohaDigitalCirculationExpiryPath
      ?? "/contrib/jzl-digital-circulation/maintenance/expire-loans";
    let response: Response;
    try {
      const token = await this.client.getServiceAccessToken();
      response = await fetch(`${this.config.kohaApiUrl}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Correlation-ID": correlationId,
        },
        body: "{}",
        signal: AbortSignal.timeout(this.config.kohaFileRequestTimeoutMs),
      });
    } catch {
      return { ok: false, httpStatus: null, code: "NETWORK_ERROR", message: "Digital circulation is temporarily unavailable.", retryable: true };
    }
    if (response.status === 401 && retryCount === 0) {
      this.client.clearServiceAccessToken();
      return this.sendExpiry(correlationId, 1);
    }
    const raw = await this.parseJson(response);
    const schema = z.object({
      scanned_count: nonnegativeSafeInteger,
      expired_count: nonnegativeSafeInteger,
      skipped_count: nonnegativeSafeInteger,
      loans: z.array(loanSchema),
      correlation_id: uuid,
    }).strict();
    if (response.status === 200) {
      const parsed = schema.safeParse(raw);
      if (!parsed.success
        || parsed.data.correlation_id !== correlationId
        || parsed.data.expired_count !== parsed.data.loans.length
        || parsed.data.loans.some(loan => loan.status !== "EXPIRED")) {
        return { ok: false, httpStatus: 200, code: "INVALID_UPSTREAM_RESPONSE", message: "Koha returned an invalid expiry response.", retryable: false };
      }
      return { ok: true, httpStatus: 200, response: parsed.data as import("./kohaTypes.js").KohaDigitalLoanExpiryResponse };
    }
    const envelope = errorEnvelopeSchema.safeParse(raw);
    const code = response.status === 401 ? "AUTHENTICATION_REQUIRED" : envelope.success ? envelope.data.error.code : "INVALID_UPSTREAM_RESPONSE";
    return {
      ok: false,
      httpStatus: response.status,
      code,
      message: "The authoritative expiry sweep could not be completed.",
      retryable: code === "DIGITAL_CIRCULATION_UNAVAILABLE" || code === "INTERNAL_ERROR",
    };
  }
}
