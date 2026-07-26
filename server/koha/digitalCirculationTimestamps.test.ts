import { afterEach, describe, expect, it } from "vitest";
import {
  DigitalCirculationTimestampError,
  digitalCirculationTimestampMs,
  normalizeDigitalCirculationTimestamp,
  normalizeOptionalDigitalCirculationTimestamp,
} from "./digitalCirculationTimestamps.js";
import { authoritativeLoanDisplayEligible } from "../services/authoritativeReaderEntitlement.js";
import type { KohaDigitalLoan } from "./kohaTypes.js";

describe("digitalCirculationTimestamps", () => {
  const previousTz = process.env.TZ;

  afterEach(() => {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  });

  it("normalizes the live naive SQL format to UTC ISO", () => {
    expect(normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48")).toBe("2026-07-26T09:24:48.000Z");
    expect(digitalCirculationTimestampMs("2026-07-26 09:24:48")).toBe(Date.UTC(2026, 6, 26, 9, 24, 48));
  });

  it("is independent of host timezone including Pacific", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48")).toBe("2026-07-26T09:24:48.000Z");
    expect(digitalCirculationTimestampMs("2026-07-26 09:24:48")).toBe(Date.UTC(2026, 6, 26, 9, 24, 48));
    process.env.TZ = "Asia/Karachi";
    expect(normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48")).toBe("2026-07-26T09:24:48.000Z");
  });

  it("preserves Z and offset-aware instants", () => {
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T09:24:48Z")).toBe("2026-07-26T09:24:48.000Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T09:24:48.000Z")).toBe("2026-07-26T09:24:48.000Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T14:24:48+05:00")).toBe("2026-07-26T09:24:48.000Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26 14:24:48+05:00")).toBe("2026-07-26T09:24:48.000Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T01:24:48-08:00")).toBe("2026-07-26T09:24:48.000Z");
  });

  it("handles fractional seconds and T-separator naive forms", () => {
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T09:24:48")).toBe("2026-07-26T09:24:48.000Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48.123")).toBe("2026-07-26T09:24:48.123Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T09:24:48.5Z")).toBe("2026-07-26T09:24:48.500Z");
    expect(normalizeDigitalCirculationTimestamp("2026-07-26T09:24:48.123456Z")).toBe("2026-07-26T09:24:48.123Z");
  });

  it("keeps null optional timestamps null", () => {
    expect(normalizeOptionalDigitalCirculationTimestamp(null)).toBeNull();
    expect(normalizeOptionalDigitalCirculationTimestamp(undefined)).toBeNull();
  });

  it("fails closed on malformed and impossible calendar values", () => {
    for (const value of [
      "",
      " ",
      "not-a-date",
      "2026-07-26",
      "2026/07/26 09:24:48",
      "2026-07-26 09:24",
      "2026-07-26 09:24:48 UTC",
      "2026-02-30 00:00:00",
      "2026-13-01 00:00:00",
      "2026-07-26 24:00:00",
      "2026-07-26T09:24:48+99:00",
    ]) {
      expect(() => normalizeDigitalCirculationTimestamp(value)).toThrow(DigitalCirculationTimestampError);
    }
  });

  it("normalizes all loan lifecycle fields used by controlled loan 3", () => {
    const loan: KohaDigitalLoan = {
      loan_id: 3,
      request_id: 9,
      portal_request_id: "ca7c52bd-a4b4-445d-8763-f7d6d661831c",
      patron_id: 57,
      biblio_id: 3,
      status: "ACTIVE",
      started_at: normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48"),
      due_at: normalizeDigitalCirculationTimestamp("2026-08-09 09:24:48"),
      returned_at: normalizeOptionalDigitalCirculationTimestamp(null),
      revoked_at: normalizeOptionalDigitalCirculationTimestamp(null),
      expired_at: normalizeOptionalDigitalCirculationTimestamp(null),
      renewal_count: 0,
      row_version: 1,
      created_at: normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48"),
      updated_at: normalizeDigitalCirculationTimestamp("2026-07-26 09:24:48"),
    };
    expect(loan.started_at).toBe("2026-07-26T09:24:48.000Z");
    expect(loan.due_at).toBe("2026-08-09T09:24:48.000Z");
    expect(loan.returned_at).toBeNull();
    expect(loan.revoked_at).toBeNull();
    expect(loan.expired_at).toBeNull();
    expect(authoritativeLoanDisplayEligible(loan, new Date("2026-07-26T14:00:00.000Z"))).toBe(true);
    expect(authoritativeLoanDisplayEligible(loan, new Date("2026-07-26T09:00:00.000Z"))).toBe(false);
  });
});
