import { describe, expect, it } from "vitest";
import fs from "node:fs";

const source=fs.readFileSync(new URL("./AdminEbookRequests.tsx",import.meta.url),"utf8");
const app=fs.readFileSync(new URL("../App.tsx",import.meta.url),"utf8");

describe("eBook approval UI contract",()=>{
  it("renders request decision states and disables duplicate actions",()=>{for(const text of ["eBook Requests","pending","approved","rejected","Approve","Reject","processing === item.request_id"])expect(source).toContain(text);expect(source).toContain("portalApi.approveEbookRequest");expect(source).toContain("portalApi.rejectEbookRequest");});
  it("uses accessible, keyboard-managed decision dialogs",()=>{for(const text of ['role="dialog"','aria-modal="true"','aria-labelledby="request-decision-title"','Rejection reason','useAccessibleDialog','disabled={!!processing}'])expect(source).toContain(text);expect(source).not.toContain("window.prompt");expect(source).not.toContain("window.confirm");});
  it("keeps reader access hidden while a student request is pending",()=>{for(const text of ["Request eBook","Submitting Request...","Pending Librarian Approval","Request Rejected","Check Status"])expect(app).toContain(text);expect(app).toContain('catalogueState?.state==="REQUEST_PENDING"');expect(app).not.toContain("patronEbookRequest");});
  it("does not poll and isolates request-status failures from patron authentication",()=>{expect(app).toContain("const checkActiveLoan");expect(app).not.toMatch(/setInterval\([^)]*checkActiveLoan/);const statusHandler=app.slice(app.indexOf("const checkActiveLoan"),app.indexOf("// Submit an approval request"));expect(statusHandler).not.toContain("setCurrentPatron(null)");});
  it("uses only same-origin portal API helpers",()=>{expect(source).not.toMatch(/fetch\(|https?:\/\/|Authorization|readerToken|client_secret/);});
});
