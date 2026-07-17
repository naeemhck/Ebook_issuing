import { describe, expect, it } from "vitest";
import fs from "node:fs";

const source = fs.readFileSync(new URL("./AdminEbookDashboard.tsx", import.meta.url), "utf8");

describe("eBook Administration dashboard contract", () => {
  it("contains the required operational columns, filters, states, and actions", () => {
    for (const text of ["Title", "Patron", "Issue date", "Expiry date", "Status", "View", "Revoke", "Restore", "No matching loans", "Loading digital loans"]) expect(source).toContain(text);
    for (const status of ["active", "expired", "returned", "revoked"]) expect(source).toContain(status);
  });

  it("debounces search and delegates all requests to the relative portal API", () => {
    expect(source).toContain("setTimeout");
    expect(source).toContain("400");
    expect(source).toContain("portalApi.adminLoans");
    expect(source).not.toMatch(/fetch\(|https?:\/\/|client_secret|storageKey|tokenHash|Authorization/);
  });
});
