import { describe, expect, it, vi } from "vitest";
import type { SafePatronUser } from "../koha/kohaTypes.js";
import {
  createPrismaEbookMappingResolver,
  createPrismaRequestShadowRepository,
} from "./kohaBackedEbookRequestRepository.js";

const user: SafePatronUser = {
  role: "PATRON",
  kohaPatronId: "53",
  cardnumber: "student-card",
  firstname: "Test",
  surname: "Student",
  categoryCode: "STUDENT",
  branchCode: "MAIN",
  department: "Computing",
  email: "student@example.test",
};
const ebookId = "1f661d0e-0e9e-4b22-89f5-14f137c980d7";
const portalRequestId = "6ae77f0a-0d60-43f3-b1ae-d034b4912038";

function database(ebook: { id: string; kohaBiblioId: number } | null = {
  id: ebookId,
  kohaBiblioId: 1,
}) {
  return {
    ebook: {
      findUnique: vi.fn(async () => ebook),
    },
    ebookAccessRequest: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: unknown) => args as never),
    },
  };
}

describe("Koha-backed request Prisma adapters", () => {
  it("resolves the exact portal UUID to its stored unique biblionumber", async () => {
    const db = database();
    await expect(createPrismaEbookMappingResolver(db).resolve(ebookId)).resolves.toEqual({
      ebookId,
      biblioId: 1,
      valid: true,
    });
    expect(db.ebook.findUnique).toHaveBeenCalledWith({
      where: { id: ebookId },
      select: { id: true, kohaBiblioId: true },
    });
  });

  it("returns null for an unknown portal eBook", async () => {
    await expect(createPrismaEbookMappingResolver(database(null)).resolve(ebookId)).resolves.toBeNull();
  });

  it("marks a non-positive stored mapping invalid", async () => {
    await expect(createPrismaEbookMappingResolver(database({
      id: ebookId,
      kohaBiblioId: 0,
    })).resolve(ebookId)).resolves.toMatchObject({ valid: false });
  });

  it("uses the authoritative UUID as the local primary key and trusted session snapshots", async () => {
    const db = database();
    const repository = createPrismaRequestShadowRepository(user, db);
    const requestedAt = new Date("2026-07-23T12:00:00Z");
    await repository.createPending({
      portalRequestId,
      patronId: 53,
      ebookId,
      requestedAt,
    });
    expect(db.ebookAccessRequest.create).toHaveBeenCalledWith({
      data: {
        id: portalRequestId,
        ebookId,
        kohaPatronId: 53,
        patronCardnumberSnapshot: "student-card",
        patronNameSnapshot: "Test Student",
        patronCategoryCodeSnapshot: "STUDENT",
        departmentSnapshot: "Computing",
        branchCodeSnapshot: "MAIN",
        requestedAt,
      },
      include: {
        ebook: true,
        issue: { include: { ebook: true } },
      },
    });
    expect(JSON.stringify(db.ebookAccessRequest.create.mock.calls)).not.toMatch(
      /pluginRequestId|plugin_request_id|requestId":7|token|secret|path/i,
    );
  });

  it("looks for an existing pending compatibility row before creating a shadow", async () => {
    const db = database();
    const repository = createPrismaRequestShadowRepository(user, db);
    await repository.findPendingByPatronAndEbook(53, ebookId);
    expect(db.ebookAccessRequest.findFirst).toHaveBeenCalledWith({
      where: {
        kohaPatronId: 53,
        ebookId,
        status: "PENDING",
      },
      include: {
        ebook: true,
        issue: { include: { ebook: true } },
      },
      orderBy: { requestedAt: "desc" },
    });
  });

  it("refuses a command patron that differs from the authenticated snapshot", async () => {
    const db = database();
    const repository = createPrismaRequestShadowRepository(user, db);
    await expect(repository.createPending({
      portalRequestId,
      patronId: 99,
      ebookId,
      requestedAt: new Date(),
    })).rejects.toThrow("does not match");
    expect(db.ebookAccessRequest.create).not.toHaveBeenCalled();
  });

  it("rejects an invalid authenticated patron snapshot before database access", () => {
    expect(() => createPrismaRequestShadowRepository({
      ...user,
      kohaPatronId: "not-a-number",
    }, database())).toThrow("authenticated patron snapshot is invalid");
  });

  it("classifies only Prisma unique violations as concurrency races", () => {
    const repository = createPrismaRequestShadowRepository(user, database());
    expect(repository.isUniqueConstraintError({ code: "P2002" })).toBe(true);
    expect(repository.isUniqueConstraintError({ code: "P2034" })).toBe(false);
    expect(repository.isUniqueConstraintError(new Error("P2002"))).toBe(false);
  });
});
