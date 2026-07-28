import { expect, test, type Page } from "@playwright/test";
import { disconnectDatabase } from "../../server/db/prisma.js";
import { ids, resetE2eData } from "../seed-data.js";

async function login(page: Page, username = "student123") {
  await page.goto("/catalogue");
  await page.getByLabel("Username or card number").fill(username);
  await page.getByLabel("Password").fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome,/ })).toBeVisible();
}

test.beforeEach(async () => { await resetE2eData(); });
test.afterAll(async () => { await disconnectDatabase(); });

test("logs in, restores the session after refresh, and renders owned loan states and progress", async ({ page }) => {
  await login(page);
  await expect(page.getByText("Progress Book")).toBeVisible();
  await expect(page.getByText("Last read on page 12", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: /Welcome, Farhan Naeem/ })).toBeVisible();
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Active loans" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue reading" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Read", exact: true })).toHaveCount(1);
  for (const title of ["Expired Book", "Returned Book"]) {
    const card = page.getByRole("heading", { name: title }).locator("xpath=ancestor::article");
    await expect(card.getByRole("button", { name: /read|return/i })).toHaveCount(0);
  }
  await expect(page.getByText("Other Patron Book")).toHaveCount(0);
});

test("handles an empty account as a normal My Loans state", async ({ page }) => {
  await login(page, "faculty456");
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByText("You have no eBook loan history yet.", { exact: false })).toBeVisible();
});

test("keeps renewal unavailable when disabled without ending the patron session", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByRole("button", { name: "Renew eBook" })).toHaveCount(0);
  const renewal = await page.request.post(`/api/loans/${ids.progressLoan}/renew`);
  expect(renewal.status()).toBe(409);
  expect((await renewal.json()).error).toMatchObject({ code: "RENEWALS_DISABLED" });
  const session = await page.request.get("/api/auth/me");
  expect(session.ok()).toBeTruthy();
  expect((await session.json()).authenticated).toBe(true);
});

test("returns a loan in the UI and revokes an already issued reader token", async ({ page }) => {
  await login(page);
  const tokenResponse = await page.request.post("/api/secure/request-token", { data: { issue_id: ids.progressLoan, ebook_id: ids.progressEbook } });
  expect(tokenResponse.ok()).toBeTruthy();
  const { readerToken } = await tokenResponse.json();
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  const card = page.getByRole("heading", { name: "Progress Book" }).locator("xpath=ancestor::article");
  page.once("dialog", dialog => dialog.accept());
  await card.getByRole("button", { name: "Return eBook" }).click();
  await expect(card.getByText("Returned", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /read|return/i })).toHaveCount(0);
  const denied = await page.request.get(`/api/reader/${ids.progressLoan}/document`, { headers: { Authorization: `Bearer ${readerToken}` } });
  expect(denied.status()).toBe(403);
});

test("preserves a patron when loans returns 401 but auth confirms the session", async ({ page }) => {
  await login(page);
  await page.route("**/api/loans/my", route => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "AUTH_REQUIRED" } }) }));
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My eBooks unavailable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
});

test("preserves a patron when loans returns 401 and session confirmation fails", async ({ page }) => {
  await login(page);
  await page.route("**/api/loans/my", route => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "AUTH_REQUIRED" } }) }));
  await page.route("**/api/auth/me", route => route.abort("failed"));
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByText("session could not be verified", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
});

test("redirects to login only when auth confirms the session is anonymous", async ({ page }) => {
  await login(page);
  await page.route("**/api/loans/my", route => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "AUTH_REQUIRED" } }) }));
  await page.route("**/api/auth/me", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ authenticated: false, user: null }) }));
  await page.getByRole("button", { name: "My eBooks", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("prevents cross-patron listing, return, and reader-session creation", async ({ page }) => {
  await login(page);
  const loans = await page.request.get("/api/loans/my");
  expect((await loans.json()).loans.some((loan: { loan_id: string }) => loan.loan_id === ids.otherLoan)).toBe(false);
  expect((await page.request.post(`/api/loans/${ids.otherLoan}/return`)).status()).toBe(403);
  expect((await page.request.post("/api/secure/request-token", { data: { issue_id: ids.otherLoan, ebook_id: ids.otherEbook } })).status()).toBe(403);
});
