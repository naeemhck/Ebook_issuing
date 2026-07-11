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
