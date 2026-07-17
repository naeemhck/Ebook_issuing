import { describe, expect, it } from "vitest";
import { canOpenLoan, groupLoans, readerActionLabel, readingStatusLabel, remainingTimeLabel } from "./MyEbooks";
import type { MyEbookLoan } from "../types";

function loan(status: MyEbookLoan["status"], id = status): MyEbookLoan {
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
    expect(remainingTimeLabel("2026-07-16T23:00:00.000Z", new Date("2026-07-16T12:00:00.000Z"))).toBe("Expires today");
    expect(remainingTimeLabel("2026-07-18T12:00:00.000Z", new Date("2026-07-16T12:00:00.000Z"))).toBe("2 days remaining");
    expect(remainingTimeLabel("2026-07-15T12:00:00.000Z", new Date("2026-07-16T12:00:00.000Z"))).toBe("Expired");
  });

  it("exposes reader actions only for active readable loans", () => {
    const active = loan("active");
    expect(canOpenLoan(active)).toBe(true);
    expect(readerActionLabel(active)).toBe("Read");
    expect(canOpenLoan(loan("expired"))).toBe(false);
    expect(canOpenLoan(loan("returned"))).toBe(false);
  });

  it("displays PostgreSQL progress consistently", () => {
    const active = { ...loan("active"), reading_progress: { locationType: "PAGE", locationValue: "12", totalSeconds: 125 } };
    expect(readingStatusLabel(active)).toContain("Last read on page 12");
    expect(readingStatusLabel(active)).toContain("2 min read");
    expect(readerActionLabel(active)).toBe("Continue reading");
  });

  it("treats an empty loan list as a normal grouped state", () => {
    expect(groupLoans([])).toEqual({ active: [], expired: [], returned: [], invalid: [] });
  });
});
