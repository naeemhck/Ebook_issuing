export interface Ebook {
  ebook_id: string;
  koha_biblio_id: string;
  title: string;
  author: string;
  year: number;
  isbn: string;
  publisher?: string | null;
  cover_url?: string | null;
  pages: number;
  file_ref: string;
  file_type: "PDF" | "EPUB";
  fileAvailable?: boolean;
  download_allowed: boolean;
  access_policy: {
    issue_duration_days: number;
    allowed_departments: string[];
  };
}

export interface EbookIssue {
  issue_id: string;
  koha_patron_id: string;
  patron_name: string;
  ebook_id: string;
  ebook_title?: string;
  ebook_author?: string;
  issued_at: string;
  expires_at: string;
  status: "ACTIVE" | "EXPIRED" | "RETURNED" | "REVOKED";
}

export type EbookRequestStatus = "pending" | "approved" | "rejected" | "cancelled" | "expired";
export interface EbookAccessRequest {
  request_id: string;
  patron_id: string;
  ebook_id: string;
  biblio_id: string;
  title: string;
  author: string;
  status: EbookRequestStatus;
  requested_at: string;
  approved_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  issue: EbookIssue | null;
}
export interface LibrarianEbookRequest extends EbookAccessRequest {
  patron_name: string;
  patron_cardnumber: string;
  approved_by?: string | null;
  rejected_by?: string | null;
}

export interface ReadingHistory {
  history_id: string;
  issue_id: string;
  patron_id: string;
  patron_name: string;
  ebook_id: string;
  ebook_title: string;
  opened_at: string;
  last_page: number;
  time_spent_seconds: number;
}

export interface DownloadLog {
  log_id: string;
  issue_id: string;
  patron_id: string;
  patron_name: string;
  ebook_id: string;
  ebook_title: string;
  allowed: boolean;
  downloaded_at: string;
  ip_address: string;
}

export interface KohaPatron {
  role: "PATRON";
  kohaPatronId: string;
  cardnumber: string;
  firstname: string;
  surname: string;
  categoryCode: string;
  branchCode: string;
  email: string;
  department: string;
}

export interface CatalogSearchResult {
  kohaBiblioId: number;
  title: string;
  author: string | null;
  isbn: string | null;
  publicationYear: string | null;
  publisher: string | null;
  available: boolean;
  activeIssue: EbookIssue | null;
}

export interface CatalogSearchResponse {
  query: string;
  page: number;
  limit: number;
  total: number;
  results: CatalogSearchResult[];
}

export type LoanStatus = "active" | "expired" | "returned" | "revoked" | "invalid";

export interface MyEbookLoan {
  loan_id: string;
  ebook_id: string;
  biblio_id: string;
  title: string;
  author: string;
  cover_url: string | null;
  issued_at: string;
  due_at: string;
  returned_at: string | null;
  status: LoanStatus;
  can_read: boolean;
  can_return: boolean;
  can_renew?: boolean;
  renewal_count?: number;
  remaining_renewals?: number | null;
  remaining_seconds: number;
  reader_issue_id: string;
  reading_progress?: {
    locationType: string;
    locationValue: string;
    totalSeconds: number;
  } | null;
}

export type AdminLoanStatus = "active" | "expired" | "returned" | "revoked";

export interface AdminLoanSummary {
  loan_id: string;
  title: string;
  author: string;
  patron_name: string;
  patron_identifier: string;
  issued_at: string;
  expires_at: string;
  status: AdminLoanStatus;
  returned_at: string | null;
  revoked_at: string | null;
  last_access_at: string | null;
  can_revoke: boolean;
  can_restore: boolean;
}

export interface AdminLoanListResponse {
  loans: AdminLoanSummary[];
  pagination: { page: number; limit: number; total: number; pages: number };
  counts: Record<AdminLoanStatus, number>;
}

export interface AdminLoanDetailResponse {
  loan: AdminLoanSummary & { mapping_valid: boolean };
  reader_sessions: { active: number; revoked: number; expired: number; last_activity_at: string | null };
  access_history: Array<{ event_id: string; event_type: string; result: string; reason: string | null; occurred_at: string }>;
  audit_events: Array<{ audit_id: string; action: string; librarian: string; result: string; occurred_at: string }>;
}
