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
      if (!response.ok) throw new KohaError("KOHA_OAUTH_ERROR", `Koha OAuth request failed with status ${response.status}.`, response.status);
      const body = await response.json() as { access_token?: string; expires_in?: number };
      if (!body.access_token) throw new KohaError("KOHA_OAUTH_ERROR", "Koha OAuth response did not contain an access token.");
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
    let response: Response;
    try { response = await fetch(`${this.config.kohaApiUrl}/patrons?${field}=${encodeURIComponent(value)}`, { headers: await this.getServiceHeaders(), signal: AbortSignal.timeout(30000) }); }
    catch { throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable."); }
    if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "The configured Koha patron endpoint was not found.", 404);
    if (response.status === 401 || response.status === 403) throw new KohaError("KOHA_PERMISSION_DENIED", "The Koha service account cannot search patrons.", response.status);
    if (!response.ok) throw new KohaError("KOHA_UNAVAILABLE", `Koha patron lookup failed with status ${response.status}.`, response.status);
    const records = await response.json() as KohaPatronRecord[];
    return Array.isArray(records) ? records[0] ?? null : null;
  }
  findPatronByCardnumber(value: string) { return this.findPatron("cardnumber", value); }
  findPatronByUserid(value: string) { return this.findPatron("userid", value); }

  async verifyPatronCredentials(input: { identifier: string; identifierType: "cardnumber" | "userid"; password: string; patronId: string }): Promise<boolean> {
    const { identifier, identifierType, password, patronId } = input;
    if (this.config.useSimulatedKoha) return mockPatrons.some((p) => (p.cardnumber === identifier || p.userid === identifier) && p.password === password && p.patron_id === patronId);
    const path = this.config.patronVerifyPath.replace("{patronId}", encodeURIComponent(patronId));
    if (path === "/auth/password/validation") {
      let response: Response;
      try {
        response = await fetch(`${this.config.kohaApiUrl}${path}`, {
          method: "POST",
          headers: { ...(await this.getServiceHeaders()), "Content-Type": "application/json" },
          body: JSON.stringify({ identifier, password }),
          signal: AbortSignal.timeout(this.config.patronAuthTimeoutMs ?? 10000)
        });
      } catch { throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable."); }
      const contentType = response.headers.get("content-type") ?? "";
      let body: any = null; let bodyWasJson = false;
      if (contentType.includes("json")) { try { body = await response.json(); bodyWasJson = true; } catch { /* classified below */ } }
      const kohaMessage = String(body?.error ?? body?.message ?? "");
      console.info("AUTH_BASIC_VERIFY_RESULT", { status: response.status, path, kohaError: kohaMessage || undefined, requiredPermissions: body?.required_permissions, contentType, bodyWasJson, identifierType });
      if (response.ok) {
        // Koha's contract defines 201 as successful validation. Some installations
        // return no representation; when patron_id is present, still bind it to lookup.
        if (body?.patron_id !== undefined && String(body.patron_id) !== patronId) throw new KohaError("KOHA_AUTH_RESPONSE_INVALID", "Koha returned an unexpected patron identity.", response.status);
        return true;
      }
      if (response.status === 400 && kohaMessage.toLowerCase().includes("validation failed")) return false;
      if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "The configured Koha patron verification endpoint was not found.", 404);
      if (response.status === 401 || response.status === 403) throw new KohaError("KOHA_PATRON_AUTH_ENDPOINT_FORBIDDEN", "The Koha service account cannot use the patron password-validation endpoint.", response.status);
      if (!bodyWasJson) throw new KohaError("KOHA_AUTH_RESPONSE_INVALID", "Koha returned an invalid patron authentication response.", response.status);
      throw new KohaError("KOHA_AUTH_RESPONSE_INVALID", "Koha returned an unexpected patron authentication response.", response.status);
    }
    let response: Response;
    try { response = await fetch(`${this.config.kohaApiUrl}${path}`, { headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${identifier}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(this.config.patronAuthTimeoutMs ?? 10000) }); }
    catch { throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable."); }
    const contentType = response.headers.get("content-type") ?? "";
    let body: any = null; let bodyWasJson = false;
    if (contentType.includes("json")) { try { body = await response.json(); bodyWasJson = true; } catch { /* classified below */ } }
    const kohaMessage = String(body?.error ?? body?.message ?? body?.exception ?? "");
    const requiredPermissions = body?.required_permissions ?? body?.requiredPermissions;
    console.info("AUTH_BASIC_VERIFY_RESULT", { status: response.status, path, kohaError: kohaMessage || undefined, requiredPermissions, contentType, bodyWasJson, identifierType });
    if (response.ok) return true;
    if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "The configured Koha patron verification endpoint was not found.", 404);
    const normalized = kohaMessage.toLowerCase();
    if (normalized.includes("expired") && normalized.includes("password")) throw new KohaError("PASSWORD_EXPIRED", "Your Koha password has expired. Please contact the library.", response.status);
    if (normalized.includes("public api") && (normalized.includes("disabled") || normalized.includes("not enabled"))) throw new KohaError("KOHA_PUBLIC_API_DISABLED", "Koha patron API access is disabled.", response.status);
    if (response.status === 401 || normalized.includes("invalid password") || normalized.includes("authentication failure") || normalized.includes("invalid credentials")) return false;
    if (response.status === 403 && (requiredPermissions || normalized.includes("permission") || normalized.includes("authorization failure"))) throw new KohaError("KOHA_PATRON_AUTH_ENDPOINT_FORBIDDEN", "Patron authentication is temporarily unavailable because the Koha verification endpoint is not configured for patron access.", 403);
    if (!bodyWasJson) throw new KohaError("KOHA_AUTH_RESPONSE_INVALID", "Koha returned an invalid patron authentication response.", response.status);
    if (response.status === 403) throw new KohaError("KOHA_PATRON_AUTH_ENDPOINT_FORBIDDEN", "Patron authentication is temporarily unavailable because the Koha verification endpoint is not configured for patron access.", 403);
    throw new KohaError("KOHA_AUTH_RESPONSE_INVALID", "Koha returned an unexpected patron authentication response.", response.status);
  }
  async authenticatePatron(cardnumber: string, password: string): Promise<SafePatronUser | null> {
    let identifierType: "cardnumber" | "userid" = "cardnumber";
    let patron = await this.findPatronByCardnumber(cardnumber);
    if (!patron) { identifierType = "userid"; patron = await this.findPatronByUserid(cardnumber); }
    if (!patron) return null; console.info("AUTH_PATRON_LOOKUP_SUCCEEDED"); if (!await this.verifyPatronCredentials({ identifier: cardnumber, identifierType, password, patronId: String(patron.patron_id) })) return null;
    return { role: "PATRON", kohaPatronId: String(patron.patron_id), cardnumber: patron.cardnumber ?? cardnumber, firstname: patron.firstname ?? "", surname: patron.surname ?? "", categoryCode: patron.category_id ?? patron.categorycode ?? "", branchCode: patron.branch_id ?? patron.branchcode ?? "", department: patron.department ?? patron.category_id ?? "All", email: patron.email ?? "" };
  }
  async verifyLibrarianCredentials(username: string, password: string): Promise<boolean> {
    if (this.config.useSimulatedKoha) return username === "librarian" && password === "password";
    let response: Response;
    try { response = await fetch(`${this.config.kohaApiUrl}${this.config.adminVerifyPath}`, { headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(30000) }); }
    catch { throw new KohaError("KOHA_UNAVAILABLE", "Koha is unavailable."); }
    if (response.status === 404) throw new KohaError("KOHA_ENDPOINT_NOT_FOUND", "The configured Koha librarian verification endpoint was not found.", 404);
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



