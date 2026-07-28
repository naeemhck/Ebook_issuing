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

export type KohaDigitalRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "EXPIRED";

export interface KohaDigitalRequestListItem {
  request_id: number;
  portal_request_id: string;
  patron_id: number;
  biblio_id: number;
  status: KohaDigitalRequestStatus;
  requested_at: string;
  approved_at: string | null;
  rejected_at: string | null;
  expires_at: string | null;
  row_version: number;
  updated_at: string;
}

export interface KohaDigitalRequestListCommand {
  patronId: number;
  page: number;
  perPage: number;
  correlationId: string;
}

export type KohaDigitalRequestListResult =
  | { ok: true; httpStatus: 200; response: { requests: KohaDigitalRequestListItem[]; pagination: KohaDigitalLoanListResponse["pagination"] } }
  | { ok: false; httpStatus: number | null; code: KohaDigitalLoanListErrorCode; message: string; retryable: boolean };

export type KohaDigitalLoanStatus =
  | "ACTIVE"
  | "RENEWAL_PENDING"
  | "RETURNED"
  | "EXPIRED"
  | "REVOKED";

export interface KohaDigitalLoan {
  loan_id: number;
  request_id: number;
  portal_request_id: string;
  patron_id: number;
  biblio_id: number;
  status: KohaDigitalLoanStatus;
  started_at: string;
  due_at: string;
  returned_at: string | null;
  revoked_at: string | null;
  expired_at: string | null;
  renewal_count: number;
  row_version: number;
  created_at: string;
  updated_at: string;
}

export interface KohaDigitalLoanListResponse {
  loans: KohaDigitalLoan[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
}

export interface KohaDigitalLoanListCommand {
  patronId: number;
  page: number;
  perPage: number;
  correlationId: string;
}

export type KohaDigitalLoanListErrorCode =
  | "INVALID_INPUT"
  | "AUTHENTICATION_REQUIRED"
  | "SERVICE_ACCOUNT_NOT_AUTHORIZED"
  | "DIGITAL_CIRCULATION_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "INVALID_UPSTREAM_RESPONSE"
  | "NETWORK_ERROR";

export type KohaDigitalLoanListResult =
  | {
      ok: true;
      httpStatus: 200;
      response: KohaDigitalLoanListResponse;
    }
  | {
      ok: false;
      httpStatus: number | null;
      code: KohaDigitalLoanListErrorCode;
      message: string;
      retryable: boolean;
    };

export interface KohaDigitalLoanReturnCommand {
  loanId: number;
  patronId: number;
  portalRequestId: string;
  expectedRowVersion: number;
  correlationId: string;
}

export interface KohaDigitalLoanReturnResponse {
  loan: KohaDigitalLoan;
  idempotent_replay: boolean;
  correlation_id: string;
}

export type KohaDigitalLoanReturnErrorCode =
  | "INVALID_INPUT"
  | "AUTHENTICATION_REQUIRED"
  | "SERVICE_ACCOUNT_NOT_AUTHORIZED"
  | "LOAN_NOT_FOUND"
  | "LOAN_CORRELATION_MISMATCH"
  | "VERSION_CONFLICT"
  | "LOAN_NOT_RETURNABLE"
  | "DIGITAL_CIRCULATION_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "INVALID_UPSTREAM_RESPONSE"
  | "NETWORK_ERROR";

export type KohaDigitalLoanReturnResult =
  | {
      ok: true;
      httpStatus: 200;
      response: KohaDigitalLoanReturnResponse;
    }
  | {
      ok: false;
      httpStatus: number | null;
      code: KohaDigitalLoanReturnErrorCode;
      message: string;
      retryable: boolean;
    };

export type KohaDigitalLoanRenewCommand = KohaDigitalLoanReturnCommand;
export type KohaDigitalLoanRenewResponse = KohaDigitalLoanReturnResponse;
export type KohaDigitalLoanRenewErrorCode =
  | "INVALID_INPUT"
  | "AUTHENTICATION_REQUIRED"
  | "SERVICE_ACCOUNT_NOT_AUTHORIZED"
  | "LOAN_NOT_FOUND"
  | "LOAN_CORRELATION_MISMATCH"
  | "VERSION_CONFLICT"
  | "RENEWALS_DISABLED"
  | "LOAN_NOT_RENEWABLE"
  | "MAXIMUM_RENEWALS_REACHED"
  | "LOAN_PAST_DUE"
  | "DIGITAL_CIRCULATION_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "INVALID_UPSTREAM_RESPONSE"
  | "NETWORK_ERROR";

export type KohaDigitalLoanRenewResult =
  | { ok: true; httpStatus: 200; response: KohaDigitalLoanRenewResponse }
  | { ok: false; httpStatus: number | null; code: KohaDigitalLoanRenewErrorCode; message: string; retryable: boolean };

export interface KohaDigitalLoanExpiryResponse {
  scanned_count: number;
  expired_count: number;
  skipped_count: number;
  loans: KohaDigitalLoan[];
  correlation_id: string;
}

export type KohaDigitalLoanExpiryResult =
  | { ok: true; httpStatus: 200; response: KohaDigitalLoanExpiryResponse }
  | { ok: false; httpStatus: number | null; code: string; message: string; retryable: boolean };
