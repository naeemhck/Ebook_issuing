export interface KohaConfig {
  kohaApiUrl: string;
  hasClientId: boolean;
  hasClientSecret: boolean;
  useSimulatedKoha: boolean;
}

export interface Ebook {
  ebook_id: string;
  koha_biblio_id: string;
  title: string;
  author: string;
  year: number;
  isbn: string;
  pages: number;
  file_ref: string;
  file_type: "PDF" | "EPUB";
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
  status: "ACTIVE" | "EXPIRED" | "RETURNED";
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
