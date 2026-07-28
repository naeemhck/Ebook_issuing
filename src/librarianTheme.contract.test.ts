import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
const requests = readFileSync(new URL("./components/AdminEbookRequests.tsx", import.meta.url), "utf8");
const loans = readFileSync(new URL("./components/AdminEbookDashboard.tsx", import.meta.url), "utf8");
const statuses = readFileSync(new URL("./components/admin/AdminStatusBadge.tsx", import.meta.url), "utf8");
const dialog = readFileSync(new URL("./components/admin/useAccessibleDialog.ts", import.meta.url), "utf8");
const admin = app.split("{/* ========== STUDENT PORTAL ========== */}")[0] ?? "";

describe("unified librarian institutional theme", () => {
  it("brands librarian login and the authenticated shell as Junaid Zaidi Library", () => {
    for (const text of ["COMSATS University Islamabad", "Junaid Zaidi Library", "Librarian eBook Portal", "Librarian Login"]) expect(admin).toContain(text);
    expect(admin).not.toContain("METROPOLITAN UNIVERSITY");
    expect(admin).not.toContain("DIGITAL ARCHIVES");
  });

  it("keeps login semantics and performance-sensitive lazy loading intact", () => {
    for (const text of ['htmlFor="admin-username"', 'htmlFor="admin-password"', 'autoComplete="username"', 'autoComplete="current-password"']) expect(admin).toContain(text);
    expect(app).toContain("const AdminEbookDashboard=lazy(");
    expect(app).toContain("const AdminEbookRequests=lazy(");
  });

  it("provides an accessible responsive librarian shell and active navigation", () => {
    expect(admin).toContain('aria-label="Librarian navigation"');
    expect(admin).toContain('aria-current={activeTab === id ? "page" : undefined}');
    for (const page of ["Digital Lending Dashboard", "Circulation Logs", "Audits & Reports", "Koha REST Setup"]) expect(admin).toContain(page);
    for (const rule of [".cui-admin-nav", ".cui-admin-content", "@media (max-width: 900px)", "@media (max-width: 560px)"]) expect(css).toContain(rule);
  });

  it("uses shared branded states, tables, controls, and status text", () => {
    for (const className of ["cui-state-card", "cui-empty-card", "cui-admin-alert", "cui-table-shell", "cui-admin-dialog", "cui-input"]) expect(`${css}${requests}${loans}`).toContain(className);
    for (const status of ["pending", "approved", "rejected", "active", "returned", "expired", "cancelled", "suspended", "unavailable", "invalid"]) expect(statuses).toContain(status);
  });

  it("manages dialog focus, Escape, focus restoration, and reduced motion", () => {
    for (const behavior of ['event.key === "Escape"', 'event.key !== "Tab"', "previous?.focus()", "lockedRef.current"]) expect(dialog).toContain(behavior);
    expect(css).toContain("prefers-reduced-motion");
    expect(requests).toContain('aria-live="polite"');
  });
});
