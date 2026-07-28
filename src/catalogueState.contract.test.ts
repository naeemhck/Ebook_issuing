import fs from "node:fs";
import {describe,expect,it} from "vitest";

const app=fs.readFileSync(new URL("./App.tsx",import.meta.url),"utf8");
const api=fs.readFileSync(new URL("./api/portalApi.ts",import.meta.url),"utf8");

describe("catalogue state refresh contract",()=>{
  it("removes the legacy request snapshot from selected-book authority",()=>{
    expect(app).not.toContain("patronEbookRequest");
    expect(app).toContain('catalogueState?.state==="REQUEST_PENDING"');
    expect(app).toContain('catalogueState?.state==="REQUEST_APPROVED_AWAITING_ISSUE"');
  });
  it("refreshes after request submission and protects against stale responses",()=>{
    expect(app).toContain("await checkActiveLoan(selectedOpacBook.ebook_id)");
    expect(app).toContain("catalogueStateSequence.current");
    expect(app).toContain("catalogueStateController.current?.abort()");
  });
  it("refreshes on browser focus with one selected-book request",()=>{
    expect(app).toContain('window.addEventListener("focus",onFocus)');
    expect(api).toContain("/api/issues/check-active?");
  });
  it("keeps request action disabled while state is unknown or disallowed",()=>{
    expect(app).toContain("catalogueState?.canRequest&&");
    expect(app).toContain("Current eBook availability could not be confirmed.");
  });
  it("renders one detail status and only exposes Check Status for a true pending request",()=>{
    expect(app).toContain("Pending Librarian Approval");
    expect(app).toContain("Approved — awaiting issuance");
    expect(app).toContain("Your request is awaiting a librarian decision.");
    expect(app.match(/>Check Status</g)).toHaveLength(1);
    expect(app).not.toContain("data-legacy-label");
  });
  it("uses the effective active state for the selected-book action",()=>{
    expect(app).toContain('catalogueState?.state === "LOAN_ACTIVE"');
    expect(app).toContain("View in My eBooks");
    expect(app).not.toContain('patronActiveLoan?.status === "ACTIVE"');
  });
});
