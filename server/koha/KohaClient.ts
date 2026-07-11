import type { AppConfig } from "../config.js";
import { KohaError } from "./kohaErrors.js";
import type { KohaPatronRecord, SafePatronUser } from "./kohaTypes.js";

const mockPatrons = [
  { patron_id: "1", cardnumber: "student123", userid: "student123", password: "password", firstname: "Farhan", surname: "Naeem", category_id: "Undergraduate", branch_id: "MAIN", email: "farhan.naeem@university.edu", department: "Computer Science" },
  { patron_id: "2", cardnumber: "faculty456", userid: "faculty456", password: "password", firstname: "Dr. Kamran", surname: "Khan", category_id: "Faculty", branch_id: "MAIN", email: "k.khan@university.edu", department: "Software Engineering" },
  { patron_id: "3", cardnumber: "student789", userid: "student789", password: "password", firstname: "Sarah", surname: "Ahmed", category_id: "Undergraduate", branch_id: "EAST", email: "sarah.ahmed@university.edu", department: "Electrical Engineering" }
];

export class KohaClient {
  private token?: { value: string; expiresAt: number };
  constructor(private config: AppConfig) {}

  async getServiceAccessToken(): Promise<string> {
    if (this.config.useSimulatedKoha) return "simulated";
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    try {
      const response = await fetch(`${this.config.kohaApiUrl}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.config.kohaClientId, client_secret: this.config.kohaClientSecret }), signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new KohaError("KOHA_UNAVAILABLE", `Koha OAuth request failed with status ${response.status}.`, response.status);
      const body = await response.json() as { access_token?: string; expires_in?: number };
      if (!body.access_token) throw new KohaError("KOHA_UNAVAILABLE", "Koha OAuth response did not contain an access token.");
      this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 300) * 1000 };
      return body.access_token;
    } catch (error) {
      if (error instanceof KohaError) throw error;
      console.error("Koha OAuth request failed:", error instanceof Error ? error.message : "unknown error");
      throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable.");
    }
  }

  async getServiceHeaders() { return { Accept: "application/json", Authorization: `Bearer ${await this.getServiceAccessToken()}` }; }
  private async findPatron(field: "cardnumber" | "userid", value: string): Promise<KohaPatronRecord | null> {
    if (this.config.useSimulatedKoha) return mockPatrons.find((p) => p[field] === value) ?? null;
    const response = await fetch(`${this.config.kohaApiUrl}/patrons?${field}=${encodeURIComponent(value)}`, { headers: await this.getServiceHeaders(), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new KohaError("KOHA_UNAVAILABLE", `Koha patron lookup failed with status ${response.status}.`, response.status);
    const records = await response.json() as KohaPatronRecord[];
    return Array.isArray(records) ? records[0] ?? null : null;
  }
  findPatronByCardnumber(value: string) { return this.findPatron("cardnumber", value); }
  findPatronByUserid(value: string) { return this.findPatron("userid", value); }

  async verifyPatronCredentials(cardnumber: string, password: string, patronId: string): Promise<boolean> {
    if (this.config.useSimulatedKoha) return mockPatrons.some((p) => (p.cardnumber === cardnumber || p.userid === cardnumber) && p.password === password && p.patron_id === patronId);
    const path = this.config.patronVerifyPath.replace("{patronId}", encodeURIComponent(patronId));
    const response = await fetch(`${this.config.kohaApiUrl}${path}`, { headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${cardnumber}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(30000) });
    console.log("STUDENT VERIFY:", response.status, path); return response.ok || response.status === 403;
  }
  async authenticatePatron(cardnumber: string, password: string): Promise<SafePatronUser | null> {
    const patron = await this.findPatronByCardnumber(cardnumber) ?? await this.findPatronByUserid(cardnumber);
    console.log("STUDENT LOOKUP:", patron ? { id: patron.patron_id, userid: patron.userid, cardnumber: patron.cardnumber } : "NOT FOUND"); if (!patron) return null; const kohaUsername = patron.userid ?? patron.cardnumber ?? cardnumber; if (!await this.verifyPatronCredentials(kohaUsername, password, String(patron.patron_id))) return null;
    return { role: "PATRON", kohaPatronId: String(patron.patron_id), cardnumber: patron.cardnumber ?? cardnumber, firstname: patron.firstname ?? "", surname: patron.surname ?? "", categoryCode: patron.category_id ?? patron.categorycode ?? "", branchCode: patron.branch_id ?? patron.branchcode ?? "", department: patron.department ?? patron.category_id ?? "All", email: patron.email ?? "" };
  }
  async verifyLibrarianCredentials(username: string, password: string): Promise<boolean> {
    if (this.config.useSimulatedKoha) return username === "librarian" && password === "password";
    const response = await fetch(`${this.config.kohaApiUrl}${this.config.adminVerifyPath}`, { headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(30000) });
    if (response.status === 403) throw new KohaError("INVALID_CREDENTIALS", "Koha credentials were not accepted for the configured librarian verification endpoint or the account lacks the required permission.", 403);
    return response.ok;
  }
  async getBiblio(id: string) {
    if (this.config.useSimulatedKoha) return { biblionumber: id, title: `Koha Bibliographic Record #${id}`, author: "Unknown Library Contributor", publisher: "University Press", publicationyear: "2024", isbn: `978-01234-${id}`, pages: "350", subject: "Academic Resource" };
    const response = await fetch(`${this.config.kohaApiUrl}/biblios/${encodeURIComponent(id)}`, { headers: await this.getServiceHeaders(), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new KohaError("KOHA_UNAVAILABLE", `Koha biblio request failed with status ${response.status}.`, response.status);
    return response.json();
  }
  async healthCheck() { await this.getServiceAccessToken(); const response = await fetch(`${this.config.kohaApiUrl}${this.config.adminVerifyPath}`, { headers: await this.getServiceHeaders(), signal: AbortSignal.timeout(30000) }); return response.ok; }
}



