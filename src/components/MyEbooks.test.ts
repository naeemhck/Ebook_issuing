import { describe, expect, it } from "vitest";
import { canOpenLoan, canReturnLoan, groupLoans, readerActionLabel, readingStatusLabel, remainingTimeLabel } from "./MyEbooks";
import type { MyEbookLoan } from "../types";

function loan(status: MyEbookLoan["status"], id: string = status): MyEbookLoan {
  return {
    loan_id: id,
    ebook_id: `ebook-${id}`,
    biblio_id: "1",
    title: "Title",
    author: "Author",
    cover_url: null,
    issued_at: "2026-07-10T12:00:00.000Z",
    due_at: "2026-07-20T12:00:00.000Z",
    returned_at: status === "returned" ? "2026-07-15T12:00:00.000Z" : null,
    status,
    can_read: status === "active",
    can_return: status === "active",
    remaining_seconds: status === "active" ? 3600 : 0,
    reader_issue_id: id
  };
}

describe("My eBooks presentation", () => {
  it("groups normalized lifecycle states without reclassifying them in the browser", () => {
    const groups = groupLoans([loan("active"), loan("expired"), loan("returned"), loan("invalid")]);
    expect(groups.active.map(item => item.loan_id)).toEqual(["active"]);
    expect(groups.expired.map(item => item.loan_id)).toEqual(["expired"]);
    expect(groups.returned.map(item => item.loan_id)).toEqual(["returned"]);
    expect(groups.invalid.map(item => item.loan_id)).toEqual(["invalid"]);
  });

  it("shows concise, deterministic remaining-time labels", () => {
    const now = new Date(2026, 6, 16, 12, 0, 0, 0);
    const expiresToday = new Date(2026, 6, 16, 23, 0, 0, 0);
    const inTwoDays = new Date(2026, 6, 18, 12, 0, 0, 0);
    const alreadyDue = new Date(2026, 6, 15, 12, 0, 0, 0);
    expect(remainingTimeLabel(expiresToday.toISOString(), now)).toBe("Expires today");
    expect(remainingTimeLabel(inTwoDays.toISOString(), now)).toBe("2 days remaining");
    expect(remainingTimeLabel(alreadyDue.toISOString(), now)).toBe("Expired");
  });

  it("exposes reader actions only for active readable loans", () => {
    const active = loan("active");
    expect(canOpenLoan(active)).toBe(true);
    expect(readerActionLabel(active)).toBe("Read");
    expect(canOpenLoan(loan("expired"))).toBe(false);
    expect(canOpenLoan(loan("returned"))).toBe(false);
  });

  it("shows Return when can_return is true even if can_read is false", () => {
    const pluginShadow = { ...loan("active", "plugin-shadow"), can_read: false, can_return: true, remaining_seconds: 0 };
    expect(canOpenLoan(pluginShadow)).toBe(false);
    expect(canReturnLoan(pluginShadow)).toBe(true);
  });

  it("hides Return when can_return is false", () => {
    expect(canReturnLoan({ ...loan("active"), can_return: false })).toBe(false);
    expect(canReturnLoan(loan("returned"))).toBe(false);
  });

  it("opens Read only when the server marks can_read true", () => {
    const entitled = { ...loan("active", "plugin-entitled"), can_read: true, remaining_seconds: 3600 };
    expect(canOpenLoan(entitled)).toBe(true);
    expect(readerActionLabel(entitled)).toBe("Read");
  });

  it("displays PostgreSQL progress consistently", () => {
    const active = { ...loan("active"), reading_progress: { locationType: "PAGE", locationValue: "12", totalSeconds: 125 } };
    expect(readingStatusLabel(active)).toContain("Last read on page 12");
    expect(readingStatusLabel(active)).toContain("2 min read");
    expect(readerActionLabel(active)).toBe("Continue reading");
  });

  it("treats an empty loan list as a normal grouped state", () => {
    expect(groupLoans([])).toEqual({ active: [], expired: [], returned: [], revoked: [], invalid: [] });
  });

  it("never relies on plugin identity fields in the DTO", () => {
    const dto = loan("active");
    expect(JSON.stringify(dto)).not.toMatch(/pluginLoanId|pluginRequestId|rowVersion|authority|portal_request/i);
  });
});
