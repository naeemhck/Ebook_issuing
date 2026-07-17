import { beforeEach, describe, expect, it, vi } from "vitest";

const { authorizeLoanAccess, findUnique, update } = vi.hoisted(() => ({
  authorizeLoanAccess: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn()
}));

vi.mock("./loanLifecycleService.js", async importOriginal => ({
  ...await importOriginal<typeof import("./loanLifecycleService.js")>(),
  authorizeLoanAccess
}));

vi.mock("../db/prisma.js", () => ({
  prisma: { readerSession: { findUnique, update } }
}));

import { validateReaderSession } from "./readerSessionService.js";

describe("reader session mapping validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findUnique.mockResolvedValue({
      id: "reader-1",
      issueId: "issue-1",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      lastActivityAt: new Date(),
      issue: { ebook: {} }
    });
    authorizeLoanAccess.mockResolvedValue({
      loan: { expiresAt: new Date(Date.now() + 3_600_000) }
    });
  });

  it.each(["GET", "HEAD"])("revalidates the protected mapping before a %s stream", async () => {
    const validateMapping = vi.fn().mockResolvedValue(true);

    await validateReaderSession("reader-token", "53", "issue-1", 300_000, validateMapping);

    expect(authorizeLoanAccess).toHaveBeenCalledWith(expect.objectContaining({
      loanId: "issue-1",
      patronId: "53",
      validateMapping
    }));
  });

  it("denies streaming when the current mapping validator rejects the loan", async () => {
    const mappingError = Object.assign(new Error("This loan is not currently readable."), {
      code: "ISSUE_INVALID",
      status: 409,
      reason: "INVALID_MAPPING"
    });
    authorizeLoanAccess.mockRejectedValue(mappingError);

    await expect(validateReaderSession("reader-token", "53", "issue-1", 300_000, vi.fn()))
      .rejects.toBe(mappingError);
    expect(update).not.toHaveBeenCalled();
  });
});
