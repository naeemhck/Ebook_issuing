import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
const student = app.split("{/* ========== STUDENT PORTAL ========== */}")[1] ?? "";

describe("CUI and Junaid Zaidi Library student identity", () => {
  it("renders the official institution, library, and application names", () => {
    expect(student).toContain("COMSATS University Islamabad");
    expect(student).toContain("Junaid Zaidi Library");
    expect(student).toContain("Student eBook Portal");
  });

  it("presents signed out as normal state while retaining a retryable real session error", () => {
    expect(student).toContain("Signed out");
    expect(student).not.toContain("Not Logged In");
    expect(student).toContain("Session check failed");
    expect(student).toContain("Retry");
  });

  it("provides labelled login fields and current-password semantics", () => {
    expect(student).toContain('htmlFor="primary-cardnumber"');
    expect(student).toContain('htmlFor="primary-password"');
    expect(student).toContain('autoComplete="username"');
    expect(student).toContain('autoComplete="current-password"');
  });

  it("uses approved empty-state language without student admin instructions", () => {
    expect(student).toContain("No digital titles are currently available.");
    expect(student).not.toContain("Ask your librarian to add titles.");
  });

  it("defines the semantic token layer and reduced-motion behavior", () => {
    for (const token of ["--cui-primary", "--cui-primary-strong", "--cui-secondary", "--cui-accent", "--cui-surface", "--cui-surface-muted", "--cui-border", "--cui-text", "--cui-text-muted", "--cui-success", "--cui-warning", "--cui-danger", "--cui-focus", "--cui-shadow"]) expect(css).toContain(token);
    expect(css).toContain("prefers-reduced-motion");
  });

  it("keeps student navigation institutional and free of portal administration", () => {
    expect(student).toContain('aria-label="Student navigation"');
    expect(student).not.toContain("btn-goto-admin");
    expect(student).not.toContain("OAuth");
  });

  it("keeps content availability separate from login and provides a safe retry", () => {
    expect(app).toContain("contentServiceStatus");
    expect(app).toContain("contentServiceError");
    expect(student).toContain("Retry catalogue");
    expect(app).toContain("loginMessage(err)");
  });

  it("implements debounced cancellable keyboard catalogue search",()=>{
    expect(app).toContain("setTimeout(()=>void performCatalogSearch(opacSearchQuery),400)");
    expect(app).toContain("catalogSearchController.current?.abort()");
    expect(student).toContain('role="search"');
    expect(student).toContain("Search the Junaid Zaidi Library eBook collection by title, author or ISBN.");
    expect(student).toContain("Searching library eBooks…");
    expect(student).toContain("No matching eBooks were found.");
    expect(student).toContain("Clear");
  });

  it("revalidates a selected Koha result through the authoritative detail endpoint",()=>{
    expect(app).toContain("portalApi.resolveBiblio(biblioId)");
    expect(app).toContain('catalog-search:${result.kohaBiblioId}');
  });

  it("keeps approval requests and reader-session errors synchronized",()=>{
    expect(app).toContain('portalApi.requestEbook(selectedOpacBook.ebook_id)');
    expect(app).toContain("await checkActiveLoan(selectedOpacBook.ebook_id)");
    expect(app).not.toContain("patronEbookRequest");
    expect(app).toContain("setLoanStatusMsg(null)");
    expect(app).toContain("readerLoading) return");
    expect(app).toContain("data.issueId===active.issue.issue_id");
    expect(app).toContain("setReaderError(readerSessionMessage(err))");
    expect(app).not.toContain("[401,403].includes(err.status)){setReaderToken(\"\");setPatronActiveLoan(null)");
  });
});
