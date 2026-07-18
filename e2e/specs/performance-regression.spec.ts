import { expect, test } from "@playwright/test";
import { disconnectDatabase } from "../../server/db/prisma.js";
import { resetE2eData } from "../seed-data.js";

test.beforeEach(async()=>{await resetE2eData();});
test.afterAll(async()=>{await disconnectDatabase();});

test("does not duplicate librarian bootstrap requests",async({page})=>{
  const counts=new Map<string,number>();
  page.on("request",request=>{const url=new URL(request.url());if(url.pathname.startsWith("/api/"))counts.set(url.pathname,(counts.get(url.pathname)??0)+1);});
  await page.goto("/");
  await page.getByRole("button",{name:"Librarian Console"}).click();
  await page.locator("#admin-username").fill("librarian");
  await page.locator("#admin-password").fill("password");
  await page.locator("#btn-admin-login").click();
  await expect(page.locator("#admin-layout")).toBeVisible();
  await page.waitForLoadState("networkidle");
  console.info("LIBRARIAN_BOOTSTRAP_REQUEST_COUNTS",Object.fromEntries(counts));
  for(const endpoint of ["/api/reports/issues","/api/reports/reading-history","/api/reports/downloads"])expect(counts.get(endpoint),endpoint).toBe(1);
  expect(counts.get("/api/ebooks")??0,"removed portal inventory bootstrap").toBe(0);
  expect(counts.get("/api/capabilities")??0,"removed storage-mode capability probe").toBe(0);
});
