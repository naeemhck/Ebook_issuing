export interface KohaPatronRecord {
  patron_id: string | number;
  cardnumber?: string;
  userid?: string;
  firstname?: string;
  surname?: string;
  category_id?: string;
  categorycode?: string;
  branch_id?: string;
  branchcode?: string;
  department?: string;
  email?: string;
}

export interface SafePatronUser {
  role: "PATRON";
  kohaPatronId: string;
  cardnumber: string;
  firstname: string;
  surname: string;
  categoryCode: string;
  branchCode: string;
  department: string;
  email: string;
}

export interface KohaEbookMetadata {
  biblioId: number;
  title: string;
  uploadId: number;
  originalFilename: string;
  mimeType: "application/pdf";
  fileSizeBytes: number;
  sha256: string | null;
  category: string;
  public: false;
  permanent: true;
  active: true;
}

export interface KohaBiblioSearchRecord {
  biblio_id: number;
  title: string;
  author: string | null;
  isbn: string | null;
  publication_year: string | number | null;
  publisher: string | null;
}

export interface KohaBiblioSearchPage {
  records: KohaBiblioSearchRecord[];
  total: number;
}

export interface KohaDigitalRequestCommand {
  portalRequestId: string;
  patronId: number;
  biblioId: number;
  idempotencyKey: string;
  correlationId: string;
}

export interface KohaDigitalRequestResponse {
  request: {
    request_id: number;
    portal_request_id: string;
    patron_id: number;
    biblio_id: number;
    status: "PENDING";
    requested_at: string;
    row_version: number;
  };
  idempotent_replay: boolean;
  duplicate_pending: boolean;
  correlation_id: string;
}

export interface KohaDigitalRequestErrorEnvelope {
  error: {
    code: string;
    message: string;
  };
}

export type KohaDigitalRequestOutcome =
  | "CREATED"
  | "IDEMPOTENT_REPLAY"
  | "DUPLICATE_PENDING";

export type KohaDigitalRequestErrorCode =
  | "INVALID_INPUT"
  | "INVALID_IDEMPOTENCY_KEY"
  | "AUTHENTICATION_REQUIRED"
  | "SERVICE_ACCOUNT_NOT_AUTHORIZED"
  | "PATRON_NOT_FOUND"
  | "BIBLIO_NOT_FOUND"
  | "CONTENT_NOT_ELIGIBLE"
  | "IDEMPOTENCY_CONFLICT"
  | "DIGITAL_CIRCULATION_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "INVALID_UPSTREAM_RESPONSE"
  | "NETWORK_ERROR";

export type KohaDigitalRequestResult =
  | {
      ok: true;
      httpStatus: 200 | 201;
      outcome: KohaDigitalRequestOutcome;
      response: KohaDigitalRequestResponse;
    }
  | {
      ok: false;
      httpStatus: number | null;
      code: KohaDigitalRequestErrorCode;
      message: string;
      retryable: boolean;
    };
