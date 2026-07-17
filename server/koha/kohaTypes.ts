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
