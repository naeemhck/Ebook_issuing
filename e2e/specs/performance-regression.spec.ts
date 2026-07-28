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
  const loginStartedAt=performance.now();
  await page.locator("#btn-admin-login").click();
  await expect(page.locator("#admin-layout")).toBeVisible();
  await expect(page.getByRole("banner").getByText("Junaid Zaidi Library",{exact:true})).toBeVisible();
  await expect(page.locator("#nav-btn-dashboard")).toHaveAttribute("aria-current","page");
  const loginMs=Math.round(performance.now()-loginStartedAt);
  await expect.poll(()=>counts.get("/api/reports/downloads")??0).toBe(1);
  console.info("LIBRARIAN_LOGIN_PERFORMANCE",{loginMs,requests:Object.fromEntries(counts)});
  expect(counts.get("/api/auth/librarian/login")).toBe(1);
  expect(loginMs).toBeLessThan(5000);
  for(const endpoint of ["/api/reports/issues","/api/reports/reading-history","/api/reports/downloads"])expect(counts.get(endpoint),endpoint).toBe(1);
  expect(counts.get("/api/ebooks")??0,"removed portal inventory bootstrap").toBe(0);
  expect(counts.get("/api/capabilities")??0,"removed storage-mode capability probe").toBe(0);
});

test("submits one patron login request within the local performance budget",async({page})=>{
  const counts=new Map<string,number>();
  page.on("request",request=>{const url=new URL(request.url());if(url.pathname.startsWith("/api/"))counts.set(url.pathname,(counts.get(url.pathname)??0)+1);});
  await page.goto("/catalogue");
  await page.getByLabel("Username or card number").fill("student123");
  await page.getByLabel("Password").fill("password");
  const loginStartedAt=performance.now();
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByRole("heading",{name:/Welcome,/})).toBeVisible();
  const loginMs=Math.round(performance.now()-loginStartedAt);
  await page.waitForLoadState("networkidle");
  console.info("PATRON_LOGIN_PERFORMANCE",{loginMs,requests:Object.fromEntries(counts)});
  expect(counts.get("/api/auth/patron/login")).toBe(1);
  expect(loginMs).toBeLessThan(5000);
});
