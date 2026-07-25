import { expect, test, type Page } from "@playwright/test";
import { disconnectDatabase } from "../../server/db/prisma.js";
import {
  ids,
  pluginUpstreamLoan,
  resetE2eData,
  writeSimulatedDigitalLoans,
} from "../seed-data.js";

async function login(page: Page) {
  await page.goto("/catalogue");
  await page.getByLabel("Username or card number").fill("student123");
  await page.getByLabel("Password").fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome,/ })).toBeVisible();
}

test.beforeEach(async () => {
  await resetE2eData();
});
test.afterAll(async () => {
  await disconnectDatabase();
});

test("plugin shadow without authoritative ACTIVE entitlement stays non-readable", async ({ page }) => {
  writeSimulatedDigitalLoans({});
  await login(page);
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  const card = page.getByRole("heading", { name: "Plugin Shadow Book" }).locator("xpath=ancestor::article");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: /read/i })).toHaveCount(0);
  const loans = await page.request.get("/api/loans/my");
  const body = await loans.json();
  const plugin = body.loans.find((loan: { loan_id: string }) => loan.loan_id === ids.pluginLoan);
  expect(plugin).toMatchObject({ can_read: false, status: "active" });
  expect(JSON.stringify(plugin)).not.toMatch(/pluginLoanId|pluginRequestId|rowVersion|KOHA_PLUGIN|authority/i);
  expect((await page.request.post("/api/secure/request-token", {
    data: { issue_id: ids.pluginLoan, ebook_id: ids.pluginEbook },
  })).status()).toBe(403);
});

test("ACTIVE authoritative entitlement enables reader token without plugin identity disclosure", async ({ page }) => {
  const upstream = pluginUpstreamLoan();
  writeSimulatedDigitalLoans({ "1": [upstream] });
  await login(page);
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  const card = page.getByRole("heading", { name: "Plugin Shadow Book" }).locator("xpath=ancestor::article");
  await expect(card.getByRole("button", { name: "Read", exact: true })).toBeVisible();
  const tokenResponse = await page.request.post("/api/secure/request-token", {
    data: { issue_id: ids.pluginLoan, ebook_id: ids.pluginEbook },
  });
  expect(tokenResponse.ok()).toBeTruthy();
  const payload = await tokenResponse.json();
  expect(payload.readerToken || payload.token).toBeTruthy();
  expect(payload.issueId).toBe(ids.pluginLoan);
  expect(JSON.stringify(payload)).not.toMatch(/pluginLoanId|pluginRequestId|rowVersion|KOHA_PLUGIN|authority|portal_request/i);
});

test("status change after token issuance denies protected reads and keeps the patron logged in", async ({ page }) => {
  const active = pluginUpstreamLoan();
  writeSimulatedDigitalLoans({ "1": [active] });
  await login(page);
  const tokenResponse = await page.request.post("/api/secure/request-token", {
    data: { issue_id: ids.pluginLoan, ebook_id: ids.pluginEbook },
  });
  expect(tokenResponse.ok()).toBeTruthy();
  const { readerToken } = await tokenResponse.json();

  writeSimulatedDigitalLoans({
    "1": [pluginUpstreamLoan({
      status: "RETURNED",
      returned_at: new Date().toISOString(),
      row_version: 2,
    })],
  });

  const denied = await page.request.get(`/api/reader/${ids.pluginLoan}/document`, {
    headers: { Authorization: `Bearer ${readerToken}` },
  });
  expect(denied.status()).toBe(403);
  const deniedBody = await denied.text();
  expect(deniedBody).not.toMatch(/%PDF|pluginLoanId|KOHA_PLUGIN/i);

  const me = await page.request.get("/api/auth/me");
  expect(me.ok()).toBeTruthy();
  const session = await me.json();
  expect(session.authenticated).toBe(true);
  expect(session.user?.kohaPatronId).toBe("1");
});

test("LOCAL protected-reader flow remains available alongside plugin entitlement", async ({ page }) => {
  writeSimulatedDigitalLoans({ "1": [pluginUpstreamLoan()] });
  await login(page);
  const localToken = await page.request.post("/api/secure/request-token", {
    data: { issue_id: ids.progressLoan, ebook_id: ids.progressEbook },
  });
  expect(localToken.ok()).toBeTruthy();
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByRole("button", { name: "Continue reading" })).toHaveCount(1);
});
