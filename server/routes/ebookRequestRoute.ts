import crypto from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { SafePatronUser } from "../koha/kohaTypes.js";
import type {
  KohaBackedEbookRequestService,
  KohaBackedRequestErrorCode,
  SafeRequestLogger,
} from "../services/kohaBackedEbookRequestService.js";
import { EbookRequestError } from "../services/ebookRequestService.js";

const requestBody = z.object({
  ebook_id: z.string().min(1),
}).strict();

const errorMapping: Readonly<
  Record<KohaBackedRequestErrorCode, { status: number; message: string }>
> = {
  INVALID_INPUT: {
    status: 400,
    message: "The eBook request is invalid.",
  },
  EBOOK_NOT_FOUND: {
    status: 404,
    message: "The eBook is not registered.",
  },
  INVALID_MAPPING: {
    status: 409,
    message: "The protected eBook mapping is not valid.",
  },
  AUTHENTICATION_REQUIRED: {
    status: 401,
    message: "Library service authentication is temporarily unavailable.",
  },
  SERVICE_ACCOUNT_NOT_AUTHORIZED: {
    status: 503,
    message: "The library request service is not currently configured.",
  },
  PATRON_NOT_FOUND: {
    status: 404,
    message: "The authenticated library patron could not be found.",
  },
  BIBLIO_NOT_FOUND: {
    status: 404,
    message: "The Koha bibliographic record could not be found.",
  },
  CONTENT_NOT_ELIGIBLE: {
    status: 409,
    message: "This record is not eligible for protected digital circulation.",
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    message: "This request conflicts with an earlier submission.",
  },
  DIGITAL_CIRCULATION_UNAVAILABLE: {
    status: 503,
    message: "The digital circulation service is temporarily unavailable.",
  },
  LOCAL_RECONCILIATION_FAILED: {
    status: 503,
    message: "The request was received but could not yet be synchronized. Please try again.",
  },
  INVALID_UPSTREAM_RESPONSE: {
    status: 502,
    message: "The library request service returned an invalid response.",
  },
  INTERNAL_ERROR: {
    status: 500,
    message: "The eBook request could not be completed.",
  },
  PLUGIN_REQUESTS_DISABLED: {
    status: 503,
    message: "The digital circulation request service is disabled.",
  },
};

type LegacyResult = {
  created: boolean;
  activeIssue: unknown | null;
  request: unknown | null;
};

interface Dependencies {
  digitalCirculationPluginRequestsEnabled: boolean;
  getLegacyEbook(ebookId: string): Promise<{ id: string } | null>;
  validateLegacyMapping(ebook: unknown): Promise<boolean>;
  requestLegacy(ebookId: string, patron: SafePatronUser): Promise<LegacyResult>;
  createKohaBackedService(
    patron: SafePatronUser,
  ): Pick<KohaBackedEbookRequestService, "createRequest">;
  serializeRequest(request: unknown): unknown;
  serializeIssue(issue: unknown): unknown;
  randomUUID?: () => string;
  logger?: SafeRequestLogger;
}

function patronNumber(patron: SafePatronUser) {
  const patronId = Number(patron.kohaPatronId);
  return Number.isSafeInteger(patronId) && patronId > 0 ? patronId : null;
}

export function createEbookRequestHandler(dependencies: Dependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const body = requestBody.parse(request.body);
      const patron = request.session.user as SafePatronUser;

      if (dependencies.digitalCirculationPluginRequestsEnabled) {
        const patronId = patronNumber(patron);
        if (patronId === null) {
          return response.status(401).json({
            error: {
              code: "AUTHENTICATION_REQUIRED",
              message: "The authenticated Koha patron identity is invalid.",
            },
          });
        }

        const randomUUID = dependencies.randomUUID ?? crypto.randomUUID;
        const portalRequestId = randomUUID();
        const idempotencyKey = randomUUID();
        const correlationId = randomUUID();
        const service = dependencies.createKohaBackedService(patron);
        const result = await service.createRequest({
          patronId,
          ebookId: body.ebook_id,
          portalRequestId,
          idempotencyKey,
          correlationId,
        });

        if (result.ok === false) {
          const mapped = errorMapping[result.code];
          dependencies.logger?.info("EBOOK_REQUEST_ROUTE_RESULT", {
            authority: "koha",
            patronId,
            ebookId: body.ebook_id,
            portalRequestId,
            correlationId,
            code: result.code,
            httpStatus: mapped.status,
            ...(result.authoritativeRequest
              ? {
                  authoritativePortalRequestId: result.authoritativeRequest.portalRequestId,
                  pluginRequestId: result.authoritativeRequest.requestId,
                }
              : {}),
          });
          return response.status(mapped.status).json({
            error: {
              code: result.code,
              message: mapped.message,
              ...(result.retryable ? { retryable: true } : {}),
            },
          });
        }

        const created = result.outcome === "CREATED";
        dependencies.logger?.info("EBOOK_REQUEST_ROUTE_RESULT", {
          authority: "koha",
          patronId,
          ebookId: body.ebook_id,
          portalRequestId,
          correlationId,
          outcome: result.outcome,
          httpStatus: created ? 201 : 200,
        });
        return response.status(created ? 201 : 200).json({
          success: true,
          state: "pending",
          message: created
            ? "Your request is pending librarian approval."
            : "Your existing request is still pending librarian approval.",
          request: dependencies.serializeRequest(result.localRequest),
        });
      }

      const ebook = await dependencies.getLegacyEbook(body.ebook_id);
      if (!ebook) {
        throw new EbookRequestError("EBOOK_NOT_FOUND", 404, "eBook is not registered.");
      }
      if (!await dependencies.validateLegacyMapping(ebook)) {
        throw new EbookRequestError(
          "INVALID_MAPPING",
          409,
          "The protected eBook mapping is not valid.",
        );
      }
      const result = await dependencies.requestLegacy(ebook.id, patron);
      dependencies.logger?.info("EBOOK_REQUEST_ROUTE_RESULT", {
        authority: "legacy",
        patronId: patronNumber(patron) ?? 0,
        ebookId: body.ebook_id,
        outcome: result.activeIssue ? "ACTIVE" : result.created ? "CREATED" : "DUPLICATE_PENDING",
        httpStatus: result.activeIssue || !result.created ? 200 : 201,
      });
      if (result.activeIssue) {
        return response.status(200).json({
          success: true,
          state: "active",
          message: "You already have an active loan for this eBook.",
          issue: dependencies.serializeIssue(result.activeIssue),
          request: null,
        });
      }
      return response.status(result.created ? 201 : 200).json({
        success: true,
        state: "pending",
        message: result.created
          ? "Your request is pending librarian approval."
          : "Your existing request is still pending librarian approval.",
        request: dependencies.serializeRequest(result.request),
      });
    } catch (error) {
      next(error);
    }
  };
}

export { errorMapping as kohaBackedRequestHttpErrorMapping };
