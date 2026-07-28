import { beforeEach, afterEach, afterAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import fs from "fs";
import path from "path";
import { createApp } from "./server.js";
import type { AppConfig } from "./server/config.js";
import { prisma } from "./server/db/prisma.js";

const databaseTestsEnabled = !!process.env.TEST_DATABASE_URL && process.env.DATABASE_URL === process.env.TEST_DATABASE_URL;
const file = path.join(process.cwd(), "data-store.json");
const original = fs.readFileSync(file, "utf8");
const fixtureCreator = "server-integration-test";
const config: AppConfig = { nodeEnv: "test", port: 3000, kohaApiUrl: "http://koha.test/api/v1", kohaClientId: "", kohaClientSecret: "", useSimulatedKoha: true, sessionSecret: "test-secret-at-least-sixteen", sessionCookieName: "test_session", patronVerifyPath: "/public/patrons/{patronId}/holds", patronAuthTimeoutMs: 10000, adminVerifyPath: "/patrons?_per_page=1", trustProxy: false, databaseUrl: process.env.TEST_DATABASE_URL ?? "postgresql://invalid:invalid@127.0.0.1:1/test", databasePoolMax: 2, databaseSsl: false, sessionTableName: "portal_sessions", issueExpiryJobEnabled: false, issueExpiryJobIntervalMs: 60000, legacyDataFile: "./data-store.json", kohaOauthTokenPath:"/oauth/token",kohaEbookMetadataPath:"/contrib/ebookcontent/ebooks/{biblioId}/metadata",kohaEbookContentPath:"/contrib/ebookcontent/ebooks/{biblioId}/content",digitalCirculationPluginRequestsEnabled:false,digitalCirculationPluginLoansEnabled:false,digitalCirculationPluginReaderEnabled:false,digitalCirculationPluginReturnsEnabled:false,kohaDigitalCirculationRequestPath:"/contrib/jzl-digital-circulation/requests",kohaDigitalCirculationPatronLoansPath:"/contrib/jzl-digital-circulation/patrons/{patronId}/loans",kohaDigitalCirculationLoanReturnPath:"/contrib/jzl-digital-circulation/loans/{loanId}/return",kohaFileRequestTimeoutMs:30000,kohaAllowedUploadCategory:"EBOOK_PDF",kohaOauthRefreshSkewSeconds:60 };
const emptyDb = () => ({ ebooks: [{ ebook_id: "eb-test", koha_biblio_id: "101", title: "Test", author: "Author", year: 2024, isbn: "x", pages: 10, file_ref: "missing.pdf", file_type: "PDF", download_allowed: false, access_policy: { issue_duration_days: 7, allowed_departments: ["All"] } }], ebook_issues: [], reading_history: [], download_logs: [], categories: [] });
beforeEach(() => fs.writeFileSync(file, JSON.stringify(emptyDb()), "utf8"));
const assertTestDatabase = () => {
  if (!databaseTestsEnabled) throw new Error("Database fixtures require DATABASE_URL to equal TEST_DATABASE_URL.");
  const databaseName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  if (!/test/i.test(databaseName)) throw new Error(`Refusing to modify non-test database ${databaseName}.`);
};
const cleanupDatabaseFixtures = async () => {
  if (!databaseTestsEnabled) return;
  assertTestDatabase();
  const ebooks = await prisma.ebook.findMany({ where: { createdBy: fixtureCreator }, select: { id: true, accessPolicyId: true } });
  const ebookIds = ebooks.map((ebook) => ebook.id);
  if (ebookIds.length) {
    const issues = await prisma.ebookIssue.findMany({ where: { ebookId: { in: ebookIds } }, select: { id: true } });
    const issueIds = issues.map((issue) => issue.id);
    await prisma.$transaction([
      prisma.downloadLog.deleteMany({ where: { issueId: { in: issueIds } } }),
      prisma.accessEvent.deleteMany({ where: { OR: [{ issueId: { in: issueIds } }, { ebookId: { in: ebookIds } }] } }),
      prisma.ebookAccessRequest.deleteMany({ where: { ebookId: { in: ebookIds } } }),
      prisma.ebookIssue.deleteMany({ where: { id: { in: issueIds } } }),
      prisma.ebook.deleteMany({ where: { id: { in: ebookIds } } }),
      prisma.accessPolicy.deleteMany({ where: { id: { in: ebooks.flatMap((ebook) => ebook.accessPolicyId ? [ebook.accessPolicyId] : []) } } }),
    ]);
  }
};
afterEach(async()=>{vi.restoreAllMocks();await cleanupDatabaseFixtures();});
afterAll(() => fs.writeFileSync(file, original, "utf8"));
const patron = async (app: any, cardnumber = "student123") => { const agent = request.agent(app); await agent.post("/api/auth/patron/login").send({ cardnumber, password: "password" }).expect(200); return agent; };
const librarian = async (app: any) => { const agent = request.agent(app); await agent.post("/api/auth/librarian/login").send({ username: "librarian", password: "password" }).expect(200); return agent; };
const seedDatabaseEbook = async (fixture: string, kohaBiblioId: number) => {
  assertTestDatabase();
  const ebookId = `server-test-${fixture}`;
  const policy = await prisma.accessPolicy.create({ data: { name: `Server integration ${fixture}`, allowedDepartments: ["All"], loanDays: 7, maxActiveLoans: 10 } });
  await prisma.ebook.create({ data: { id: ebookId, kohaBiblioId, titleCache: `Integration ${fixture}`, authorCache: "Test Author", originalFilename: "simulated.pdf", fileSizeBytes: BigInt(1024), checksumSha256: "0".repeat(64), kohaUploadIdCache: kohaBiblioId, kohaVerifiedAt: new Date(), status: "ACTIVE", accessPolicyId: policy.id, createdBy: fixtureCreator } });
  return { ebookId };
};
const createDatabaseRequest = async (app: any, agent: any, fixture: string, kohaBiblioId: number) => {
  const { ebookId } = await seedDatabaseEbook(fixture, kohaBiblioId);
  const requested = await agent.post("/api/ebook-requests").send({ ebook_id: ebookId });
  expect(requested.status, `Request fixture creation failed: ${JSON.stringify(requested.body)}`).toBe(201);
  expect(requested.body.request?.request_id, `Request fixture response was invalid: ${JSON.stringify(requested.body)}`).toEqual(expect.any(String));
  return { ebookId, request: requested.body.request };
};
const createDatabaseIssue = async (app: any, agent: any, fixture: string, kohaBiblioId: number) => {
  const { ebookId, request } = await createDatabaseRequest(app, agent, fixture, kohaBiblioId);
  const approved = await (await librarian(app)).post(`/api/admin/ebook-requests/${request.request_id}/approve`);
  expect(approved.status, `Approval fixture failed: ${JSON.stringify(approved.body)}`).toBe(200);
  expect(approved.body.issue?.issue_id, `Approval fixture response was invalid: ${JSON.stringify(approved.body)}`).toEqual(expect.any(String));
  return { ebookId, request, issue: approved.body.issue as { issue_id: string } };
};

describe("secure authentication", () => {
  it("returns an anonymous auth status", async () => { const app = await createApp(config); const res = await request(app).get("/api/auth/me").expect(200); expect(res.body).toEqual({ authenticated: false, user: null }); });
  it("rejects unauthenticated librarian routes", async () => { const app = await createApp(config); await request(app).get("/api/admin/config/status").expect(401); });
  it("prevents a patron from using librarian routes", async () => { const app = await createApp(config); await (await patron(app)).get("/api/admin/config/status").expect(403); });
  it("allows a librarian to use librarian routes", async () => { const app = await createApp(config); await (await librarian(app)).get("/api/admin/config/status").expect(200); });
  it("rejects invalid patron credentials", async () => { const app = await createApp(config); await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "wrong" }).expect(401); });
  it("classifies invalid credentials without reporting Koha unavailable", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "wrong" }).expect(401); expect(response.body.error.code).toBe("INVALID_CREDENTIALS"); });
  it("returns a bounded Koha timeout without creating a patron session", async () => { const fetchMock=vi.spyOn(globalThis,"fetch").mockRejectedValueOnce(new DOMException("timed out","TimeoutError"));const app=await createApp({...config,useSimulatedKoha:false,kohaClientId:"client",kohaClientSecret:"secret",patronVerifyPath:"/auth/password/validation"});const agent=request.agent(app);const response=await agent.post("/api/auth/patron/login").send({cardnumber:"student123",password:"password"}).expect(504);expect(response.body.error.code).toBe("KOHA_TIMEOUT");expect(response.headers["set-cookie"]).toBeUndefined();expect(fetchMock).toHaveBeenCalledTimes(1);expect((await agent.get("/api/auth/me").expect(200)).body).toEqual({authenticated:false,user:null}); });
  it("uses a non-Secure development cookie", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/patron/login").send({ cardnumber: "student123", password: "password" }).expect(200); const cookie = response.headers["set-cookie"]?.[0] ?? ""; expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("SameSite=Lax"); expect(cookie).not.toContain("; Secure"); });
  it("creates and restores a simulated patron session", async () => { const app = await createApp(config); const agent = await patron(app); const res = await agent.get("/api/auth/me").expect(200); expect(res.body.user.role).toBe("PATRON"); });
  it("destroys a session on logout", async () => { const app = await createApp(config); const agent = await patron(app); await agent.post("/api/auth/logout").expect(204); expect((await agent.get("/api/auth/me")).body.authenticated).toBe(false); });
  it("clears the cookie and keeps anonymous logout idempotent", async () => { const app = await createApp(config); const response = await request(app).post("/api/auth/logout").expect(204); expect(response.headers["set-cookie"]?.[0]).toContain("Expires=Thu, 01 Jan 1970"); });
  it("never exposes the client secret", async () => { const app = await createApp(config); const res = await (await librarian(app)).get("/api/admin/config/status").expect(200); expect(JSON.stringify(res.body)).not.toContain("kohaClientSecret"); });
  it("rejects spoofed identity fields during issue creation", async () => { const app = await createApp(config); await (await patron(app)).post("/api/issues").send({ ebook_id: "eb-test", koha_patron_id: "victim" }).expect(400); });
  it("requires a patron session for the My eBooks loan list", async () => { const app = await createApp(config); await request(app).get("/api/loans/my").expect(401); });
  it("keeps My Loans local when plugin loan sync is disabled", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const app = await createApp({ ...config, digitalCirculationPluginLoansEnabled: false });
    const agent = await patron(app);
    const response = await agent.get("/api/loans/my").expect(200);
    expect(response.body).toEqual({ loans: expect.any(Array) });
    expect(JSON.stringify(response.body)).not.toMatch(/pluginLoanId|authority|rowVersion/i);
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes("jzl-digital-circulation"))).toBe(false);
  });
  it.skipIf(!databaseTestsEnabled)("synchronizes authoritative loans when the feature flag is enabled", async () => {
    const portalRequestId = "3e5e9b3c-6e6d-4219-ab4c-71a316c663b1";
    const biblioId = 910100;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      loans: [{
        loan_id: 1, request_id: 7, portal_request_id: portalRequestId, patron_id: 1, biblio_id: biblioId,
        status: "ACTIVE", started_at: "2026-07-24T17:27:14.000Z", due_at: "2026-08-07T17:27:14.000Z",
        returned_at: null, revoked_at: null, expired_at: null, renewal_count: 0, row_version: 1,
        created_at: "2026-07-24T17:27:14.000Z", updated_at: "2026-07-24T17:27:14.000Z",
      }],
      pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const { ebookId } = await seedDatabaseEbook("plugin-sync", biblioId);
    await prisma.ebookAccessRequest.create({
      data: {
        id: portalRequestId,
        ebookId,
        kohaPatronId: 1,
        patronCardnumberSnapshot: "student123",
        patronNameSnapshot: "Farhan Naeem",
        patronCategoryCodeSnapshot: "Undergraduate",
        departmentSnapshot: "Computer Science",
        branchCodeSnapshot: "MAIN",
        status: "APPROVED",
      },
    });
    const app = await createApp({ ...config, digitalCirculationPluginLoansEnabled: true });
    const agent = await patron(app);
    const response = await agent.get("/api/loans/my").expect(200);
    expect(response.body.loans).toHaveLength(1);
    expect(response.body.loans[0]).toMatchObject({ can_read: false, status: "active", ebook_id: ebookId });
    expect(JSON.stringify(response.body)).not.toMatch(/pluginLoanId|authority|rowVersion|portal_request/i);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/patrons/1/loans?");
    const shadow = await prisma.ebookIssue.findFirst({ where: { pluginLoanId: 1 } });
    expect(shadow?.authority).toBe("KOHA_PLUGIN");
    const denied = await agent.post("/api/secure/request-token").send({ issue_id: shadow!.id, ebook_id: ebookId }).expect(403);
    expect(denied.body.error.code).toBe("LOAN_ACCESS_DENIED");
    expect((await agent.get("/api/auth/me").expect(200)).body.authenticated).toBe(true);
  });
  it("does not clear the patron session on upstream loan-sync failures", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      error: { code: "DIGITAL_CIRCULATION_UNAVAILABLE", message: "down" },
    }), { status: 503, headers: { "Content-Type": "application/json" } }));
    const app = await createApp({ ...config, digitalCirculationPluginLoansEnabled: true });
    const agent = await patron(app);
    const response = await agent.get("/api/loans/my").expect(503);
    expect(response.body.error.code).toBe("DIGITAL_CIRCULATION_UNAVAILABLE");
    expect((await agent.get("/api/auth/me").expect(200)).body).toMatchObject({ authenticated: true, user: { role: "PATRON" } });
  });
  it("requires a patron session for a self-service return", async () => { const app = await createApp(config); await request(app).post("/api/loans/loan-1/return").expect(401); });
  it("requires a librarian session for the admin loan overview", async () => { const app = await createApp(config); await request(app).get("/api/admin/loans").expect(401); });
  it("requires a patron session to create an eBook request", async () => { const app = await createApp(config); await request(app).post("/api/ebook-requests").send({ ebook_id: "eb-test" }).expect(401); });
  it("prevents patrons from using librarian request endpoints", async () => { const app = await createApp(config); await (await patron(app)).get("/api/admin/ebook-requests").expect(403); });
  it("denies a patron access to all admin loan operations", async () => { const app = await createApp(config); const agent = await patron(app); await agent.get("/api/admin/loans").expect(403); await agent.get("/api/admin/loans/00000000-0000-4000-8000-000000000001").expect(403); await agent.post("/api/admin/loans/00000000-0000-4000-8000-000000000001/revoke").expect(403); await agent.post("/api/admin/loans/00000000-0000-4000-8000-000000000001/restore").expect(403); });
  it.skipIf(!databaseTestsEnabled)("allows a librarian to request the paginated admin loan overview", async () => { const app = await createApp(config); const owner = await patron(app); const { issue } = await createDatabaseIssue(app, owner, "admin-overview", 910001); const response = await (await librarian(app)).get("/api/admin/loans?page=1&limit=10").expect(200); expect(response.body.loans).toEqual(expect.arrayContaining([expect.objectContaining({ loan_id: issue.issue_id })])); expect(response.body.pagination).toMatchObject({ page: 1, limit: 10 }); });
  it.skipIf(!databaseTestsEnabled)("prevents a patron from returning another patron's issue", async () => { const app = await createApp(config); const owner = await patron(app); const { issue } = await createDatabaseIssue(app, owner, "ownership", 910002); const other = await patron(app, "student789"); await other.post(`/api/issues/${issue.issue_id}/return`).expect(403); });
  it.skipIf(!databaseTestsEnabled)("uses a 32-byte base64url reader token", async () => { const app = await createApp(config); const agent = await patron(app); const { ebookId, issue } = await createDatabaseIssue(app, agent, "reader-token", 910003); const res = await agent.post("/api/secure/request-token").send({ issue_id: issue.issue_id, ebook_id: ebookId }).expect(200); expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/); });
  it.skipIf(!databaseTestsEnabled)("does not issue a reader token for an expired issue", async () => { const app = await createApp(config); const agent = await patron(app); const { ebookId, issue } = await createDatabaseIssue(app, agent, "expired", 910004); const expiredAt = new Date(Date.now() - 60_000); await prisma.ebookIssue.update({ where: { id: issue.issue_id }, data: { status: "EXPIRED", issuedAt: new Date(expiredAt.getTime() - 60_000), expiresAt: expiredAt } }); await agent.post("/api/secure/request-token").send({ issue_id: issue.issue_id, ebook_id: ebookId }).expect(403); });
  it.skipIf(!databaseTestsEnabled)("creates one pending request and returns it for a duplicate submission", async () => { const app=await createApp(config);const agent=await patron(app);const {ebookId,request:created}=await createDatabaseRequest(app,agent,"pending",910005);const duplicate=await agent.post("/api/ebook-requests").send({ebook_id:ebookId}).expect(200);expect(duplicate.body.request.request_id).toBe(created.request_id);expect(await prisma.ebookAccessRequest.count({where:{ebookId}})).toBe(1);expect(await prisma.ebookIssue.count({where:{ebookId}})).toBe(0);await agent.post("/api/secure/request-token").send({issue_id:created.request_id,ebook_id:ebookId}).expect(404);await agent.get(`/api/reader/${created.request_id}/document`).set("Authorization","Bearer not-a-reader-token").expect(403); });
  it.skipIf(!databaseTestsEnabled)("lists only the authenticated patron's requests",async()=>{const app=await createApp(config);const owner=await patron(app);const {request:owned}=await createDatabaseRequest(app,owner,"owned-request",910006);const other=await patron(app,"student789");const response=await other.get("/api/ebook-requests").expect(200);expect(response.body.requests).not.toEqual(expect.arrayContaining([expect.objectContaining({request_id:owned.request_id})]));await other.get(`/api/ebook-requests/${owned.request_id}`).expect(404);});
  it.skipIf(!databaseTestsEnabled)("allows a librarian to list and reject a pending request without creating a loan",async()=>{const app=await createApp(config);const owner=await patron(app);const {ebookId,request:pending}=await createDatabaseRequest(app,owner,"reject",910007);const staff=await librarian(app);const list=await staff.get("/api/admin/ebook-requests?status=pending").expect(200);expect(list.body.requests).toEqual(expect.arrayContaining([expect.objectContaining({request_id:pending.request_id})]));const rejected=await staff.post(`/api/admin/ebook-requests/${pending.request_id}/reject`).send({reason:"Course access is not approved."}).expect(200);expect(rejected.body.request).toMatchObject({status:"rejected",rejection_reason:"Course access is not approved."});expect(await prisma.ebookIssue.count({where:{ebookId}})).toBe(0);await owner.post("/api/secure/request-token").send({issue_id:pending.request_id,ebook_id:ebookId}).expect(404);await staff.post(`/api/admin/ebook-requests/${pending.request_id}/approve`).expect(409);});
  it.skipIf(!databaseTestsEnabled)("creates exactly one loan for concurrent approval attempts",async()=>{const app=await createApp(config);const owner=await patron(app);const {ebookId,request:pending}=await createDatabaseRequest(app,owner,"concurrent",910008);const first=await librarian(app);const second=await librarian(app);const responses=await Promise.all([first.post(`/api/admin/ebook-requests/${pending.request_id}/approve`),second.post(`/api/admin/ebook-requests/${pending.request_id}/approve`)]);expect(responses.map(item=>item.status).sort()).toEqual([200,409]);expect(await prisma.ebookIssue.count({where:{ebookId}})).toBe(1);});
  it.skipIf(!databaseTestsEnabled)("denies approval when the protected mapping becomes invalid",async()=>{const app=await createApp(config);const owner=await patron(app);const {ebookId,request:pending}=await createDatabaseRequest(app,owner,"stale-mapping",910009);await prisma.ebook.update({where:{id:ebookId},data:{kohaBiblioId:0,kohaUploadIdCache:null,kohaVerifiedAt:null,status:"SUSPENDED"}});await (await librarian(app)).post(`/api/admin/ebook-requests/${pending.request_id}/approve`).expect(409);expect(await prisma.ebookIssue.count({where:{ebookId}})).toBe(0);expect((await prisma.ebookAccessRequest.findUnique({where:{id:pending.request_id}}))?.status).toBe("PENDING");});
});

describe("Koha-only protected content",()=>{
  it("has no portal PDF upload route or multipart processing",async()=>{const app=await createApp(config);const agent=await librarian(app);await agent.post("/api/admin/ebooks/any/file").set("Content-Type","multipart/form-data; boundary=invalid").send("not parsed").expect(404);});
  it("does not expose OAuth secrets through frontend assets or config status",async()=>{const secret="backend-secret-never-public";const app=await createApp({...config,kohaClientSecret:secret});const response=await (await librarian(app)).get("/api/admin/config/status").expect(200);expect(JSON.stringify(response.body)).not.toContain(secret);expect(response.body).not.toHaveProperty("pdfStorageMode");});
});

describe("catalogue search",()=>{
  it("denies unauthenticated catalogue search",async()=>{const app=await createApp(config);await request(app).get("/api/catalog/search?q=koha&page=1&limit=12").expect(401);});
  it("searches mapped Koha eBooks for an authenticated patron",async()=>{const app=await createApp(config);const agent=await patron(app);const response=await agent.get("/api/catalog/search?q=Koha&page=1&limit=12").expect(200);expect(response.body).toMatchObject({query:"Koha",page:1,limit:12,total:3});expect(response.body.results).toHaveLength(3);expect(JSON.stringify(response.body)).not.toMatch(/oauth|access_token|client_secret|192\.168\./i);});
  it("rejects short, control-character, and excessive-limit searches",async()=>{const app=await createApp(config);const agent=await patron(app);await agent.get("/api/catalog/search?q=a").expect(400);await agent.get("/api/catalog/search?q=ab%0Acd").expect(400);await agent.get("/api/catalog/search?q=koha&limit=26").expect(400);});
});
