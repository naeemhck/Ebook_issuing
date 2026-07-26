import { expect, test, type Page } from "@playwright/test";
import { disconnectDatabase } from "../../server/db/prisma.js";
import { resetE2eData } from "../seed-data.js";

async function loginLibrarian(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Librarian Console" }).click();
  await expect(page.getByRole("heading", { name: "Librarian Login" })).toBeVisible();
  await expect(page.getByText("Junaid Zaidi Library", { exact: true })).toBeVisible();
  await page.getByLabel("Koha staff username").fill("librarian");
  await page.getByLabel("Password").fill("password");
  await page.getByRole("button", { name: "Sign in to Librarian Portal" }).click();
  await expect(page.locator("#admin-layout")).toBeVisible();
}

const pendingRequest = {
  request_id: "30000000-0000-4000-8000-000000000001", patron_id: "1", patron_name: "Farhan Naeem", patron_cardnumber: "student123",
  ebook_id: "10000000-0000-4000-8000-000000000001", biblio_id: "101", title: "Progress Book", author: "Test Author", status: "pending",
  requested_at: "2026-07-20T00:00:00.000Z", approved_at: null, rejected_at: null, rejection_reason: null, issue: null
};

test.beforeEach(async () => { await resetE2eData(); });
test.afterAll(async () => { await disconnectDatabase(); });

test("covers the responsive institutional shell, request actions, and designed states", async ({ page }) => {
  let approvals = 0;
  let rejections = 0;
  let listMode: "data" | "empty" | "error" = "data";
  let releaseEmpty!: () => void;
  const emptyGate = new Promise<void>(resolve => { releaseEmpty = resolve; });
  await page.route("**/api/admin/ebook-requests**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET") {
      if (listMode === "empty") { await emptyGate; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ requests: [] }) }); }
      if (listMode === "error") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "TEST_ERROR" } }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ requests: [pendingRequest] }) });
    }
    if (url.pathname.endsWith("/approve")) { approvals += 1; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, request: { ...pendingRequest, status: "approved" }, issue: {} }) }); }
    if (url.pathname.endsWith("/reject")) { rejections += 1; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, request: { ...pendingRequest, status: "rejected" } }) }); }
    return route.continue();
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await loginLibrarian(page);
  const banner = page.getByRole("banner");
  await expect(banner.getByText("COMSATS University Islamabad", { exact: true })).toBeVisible();
  await expect(banner.getByText("Librarian eBook Portal", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Digital Lending Dashboard" })).toBeVisible();
  const requestsTab = page.locator("#nav-btn-ebook-requests");
  await requestsTab.focus();
  await expect(requestsTab).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  await requestsTab.click();
  await expect(requestsTab).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "eBook Requests" })).toBeVisible();
  // Wait for the mocked pending request row before acting — heading mounts before the list finishes loading.
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  const rejectionDialog = page.getByRole("dialog", { name: "Reject eBook request" });
  await expect(rejectionDialog.getByLabel(/Rejection reason/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rejectionDialog).toBeHidden();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("dialog", { name: "Approve eBook request" }).getByRole("button", { name: "Confirm approval" }).click();
  await expect(page.getByText("Request updated")).toBeVisible();
  await page.getByRole("button", { name: /Approved/ }).click();
  await page.getByRole("button", { name: /Pending/ }).click();
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await page.getByLabel(/Rejection reason/).fill("Duplicate request");
  await page.getByRole("button", { name: "Confirm rejection" }).click();
  await expect(page.getByText("Rejected Progress Book.")).toBeVisible();
  expect(approvals).toBe(1);
  expect(rejections).toBe(1);

  listMode = "empty";
  await page.getByRole("button", { name: /Approved/ }).click();
  await expect(page.getByRole("heading", { name: "Loading requests" })).toBeVisible();
  releaseEmpty();
  await expect(page.getByText("No approved eBook requests")).toBeVisible();
  listMode = "error";
  await page.getByRole("button", { name: /Rejected/ }).click();
  await expect(page.getByRole("alert")).toContainText("Request data unavailable");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});
