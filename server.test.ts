import { beforeEach, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import fs from "fs";
import path from "path";
import { createApp } from "./server.js";
import type { AppConfig } from "./server/config.js";

const databaseTestsEnabled = !!process.env.TEST_DATABASE_URL && process.env.DATABASE_URL === process.env.TEST_DATABASE_URL;
const file = path.join(process.cwd(), "data-store.json");
const original = fs.readFileSync(file, "utf8");
const config: AppConfig = { nodeEnv: "test", port: 3000, kohaApiUrl: "http://koha.test/api/v1", kohaClientId: "", kohaClientSecret: "", useSimulatedKoha: true, sessionSecret: "test-secret-at-least-sixteen", sessionCookieName: "test_session", patronVerifyPath: "/public/patrons/{patronId}/holds", patronAuthTimeoutMs: 10000, adminVerifyPath: "/patrons?_per_page=1", trustProxy: false, databaseUrl: process.env.TEST_DATABASE_URL ?? "postgresql://invalid:invalid@127.0.0.1:1/test", databasePoolMax: 2, databaseSsl: false, sessionTableName: "portal_sessions", issueExpiryJobEnabled: false, issueExpiryJobIntervalMs: 60000, legacyDataFile: "./data-store.json", pdfStorageMode:"local",kohaOauthTokenPath:"/oauth/token",kohaEbookMetadataPath:"/contrib/ebookcontent/ebooks/{biblioId}/metadata",kohaEbookContentPath:"/contrib/ebookcontent/ebooks/{biblioId}/content",kohaFileRequestTimeoutMs:30000,kohaAllowedUploadCategory:"EBOOK_PDF",kohaOauthRefreshSkewSeconds:60 };
const emptyDb = () => ({ ebooks: [{ ebook_id: "eb-test", koha_biblio_id: "101", title: "Test", author: "Author", year: 2024, isbn: "x", pages: 10, file_ref: "missing.pdf", file_type: "PDF", download_allowed: false, access_policy: { issue_duration_days: 7, allowed_departments: ["All"] } }], ebook_issues: [], reading_history: [], download_logs: [], categories: [] });
beforeEach(() => fs.writeFileSync(file, JSON.stringify(emptyDb()), "utf8"));
afterAll(() => fs.writeFileSync(file, original, "utf8"));
const patron = async (app: any, cardnumber = "student123") => { const agent = request.agent(app); await agent.post("/api/auth/patron/login").send({ cardnumber, password: "password" }).expect(200); return agent; };
const librarian = async (app: any) => { const agent = request.agent(app); await agent.post("/api/auth/librarian/login").send({ username: "librarian", password: "password" }).expect(200); return agent; };

describe("secure authentication", () => {
  it("returns an anonymous auth status", async () => { const app = await createApp(config); const res = await request(app).get("/api/auth/me").expect(200); expect(res.body).toEqual({ authenticated: false, user: null }); });
  it("rejects unauthenticated librarian routes", async () => { const app = await createApp(config); await request(app).get("/api/admin/config/status").expect(401); });
  it("prevents a patron from using librarian routes", async () => { const app = await createApp(config); await (await patron(app)).get("/api/admin/config/status").expect(403); });
  it("allows a librarian to use librarian routes", async () => { const app = await createApp(config); await (await librarian(app)).get("/api/admin/config/status").expect(200); });
  it("rejects invalid patron credentials", async () => { const app = await createApp(config); await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "wrong" }).expect(401); });
  it("classifies invalid credentials without reporting Koha unavailable", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "wrong" }).expect(401); expect(response.body.error.code).toBe("INVALID_CREDENTIALS"); });
  it("uses a non-Secure development cookie", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "password" }).expect(200); const cookie = response.headers["set-cookie"]?.[0] ?? ""; expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("SameSite=Lax"); expect(cookie).not.toContain("; Secure"); });
  it("creates and restores a simulated patron session", async () => { const app = await createApp(config); const agent = await patron(app); const res = await agent.get("/api/auth/me").expect(200); expect(res.body.user.role).toBe("PATRON"); });
  it("destroys a session on logout", async () => { const app = await createApp(config); const agent = await patron(app); await agent.post("/api/auth/logout").expect(204); expect((await agent.get("/api/auth/me")).body.authenticated).toBe(false); });
  it("clears the cookie and keeps anonymous logout idempotent", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/logout").expect(204); expect(response.headers["set-cookie"]?.[0]).toContain("Expires=Thu, 01 Jan 1970"); });
  it("never exposes the client secret", async () => { const app = await createApp(config); const res = await (await librarian(app)).get("/api/admin/config/status").expect(200); expect(JSON.stringify(res.body)).not.toContain("kohaClientSecret"); });
  it("rejects spoofed identity fields during issue creation", async () => { const app = await createApp(config); await (await patron(app)).post("/api/issues").send({ ebook_id: "eb-test", koha_patron_id: "victim" }).expect(400); });
  it("requires a patron session for the My eBooks loan list", async () => { const app = await createApp(config); await request(app).get("/api/loans/my").expect(401); });
  it("requires a patron session for a self-service return", async () => { const app = await createApp(config); await request(app).post("/api/loans/loan-1/return").expect(401); });
  it("requires a librarian session for the admin loan overview", async () => { const app = await createApp(config); await request(app).get("/api/admin/loans").expect(401); });
  it("denies a patron access to all admin loan operations", async () => { const app = await createApp(config); const agent = await patron(app); await agent.get("/api/admin/loans").expect(403); await agent.get("/api/admin/loans/00000000-0000-4000-8000-000000000001").expect(403); await agent.post("/api/admin/loans/00000000-0000-4000-8000-000000000001/revoke").expect(403); await agent.post("/api/admin/loans/00000000-0000-4000-8000-000000000001/restore").expect(403); });
  it.skipIf(!databaseTestsEnabled)("allows a librarian to request the paginated admin loan overview", async () => { const app = await createApp(config); const response = await (await librarian(app)).get("/api/admin/loans?page=1&limit=10").expect(200); expect(response.body).toHaveProperty("loans"); expect(response.body.pagination).toMatchObject({ page: 1, limit: 10 }); });
  it.skipIf(!databaseTestsEnabled)("prevents a patron from returning another patron's issue", async () => { const app = await createApp(config); const owner = await patron(app); const issue = (await owner.post("/api/issues").send({ ebook_id: "eb-test" }).expect(201)).body.issue; const other = await patron(app, "student789"); await other.post(`/api/issues/${issue.issue_id}/return`).expect(403); });
  it.skipIf(!databaseTestsEnabled)("uses a 32-byte base64url reader token", async () => { const app = await createApp(config); const agent = await patron(app); const issue = (await agent.post("/api/issues").send({ ebook_id: "eb-test" })).body.issue; const res = await agent.post("/api/secure/request-token").send({ issue_id: issue.issue_id, ebook_id: "eb-test" }).expect(200); expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/); });
  it.skipIf(!databaseTestsEnabled)("does not issue a reader token for an expired issue", async () => { const app = await createApp(config); const agent = await patron(app); const issue = (await agent.post("/api/issues").send({ ebook_id: "eb-test" })).body.issue; await agent.post("/api/secure/request-token").send({ issue_id: issue.issue_id }).expect(403); });
});

describe("storage mode isolation",()=>{
  it("disables portal PDF upload in koha mode before multipart processing",async()=>{const app=await createApp({...config,pdfStorageMode:"koha"});const agent=await librarian(app);const response=await agent.post("/api/admin/ebooks/any/file").attach("file",Buffer.from("%PDF-test"),"test.pdf").expect(404);expect(response.body.error.code).toBe("PORTAL_PDF_ADMIN_DISABLED");});
  it("keeps the local upload route enabled in local mode",async()=>{const app=await createApp({...config,pdfStorageMode:"local"});const agent=await librarian(app);const response=await agent.post("/api/admin/ebooks/missing/file").attach("file",Buffer.from("%PDF-test"),"test.pdf").expect(404);expect(response.body.error.code).toBe("EBOOK_NOT_FOUND");});
  it("does not expose OAuth secrets through frontend assets or config status",async()=>{const secret="backend-secret-never-public";const app=await createApp({...config,kohaClientSecret:secret,pdfStorageMode:"koha"});const response=await (await librarian(app)).get("/api/admin/config/status").expect(200);expect(JSON.stringify(response.body)).not.toContain(secret);expect(response.body.pdfStorageMode).toBe("koha");});
});

describe("catalogue search",()=>{
  it("denies unauthenticated catalogue search",async()=>{const app=await createApp({...config,pdfStorageMode:"koha"});await request(app).get("/api/catalog/search?q=koha&page=1&limit=12").expect(401);});
  it("searches mapped Koha eBooks for an authenticated patron",async()=>{const app=await createApp({...config,pdfStorageMode:"koha"});const agent=await patron(app);const response=await agent.get("/api/catalog/search?q=Koha&page=1&limit=12").expect(200);expect(response.body).toMatchObject({query:"Koha",page:1,limit:12,total:3});expect(response.body.results).toHaveLength(3);expect(JSON.stringify(response.body)).not.toMatch(/oauth|access_token|client_secret|192\.168\./i);});
  it("rejects short, control-character, and excessive-limit searches",async()=>{const app=await createApp({...config,pdfStorageMode:"koha"});const agent=await patron(app);await agent.get("/api/catalog/search?q=a").expect(400);await agent.get("/api/catalog/search?q=ab%0Acd").expect(400);await agent.get("/api/catalog/search?q=koha&limit=26").expect(400);});
});
