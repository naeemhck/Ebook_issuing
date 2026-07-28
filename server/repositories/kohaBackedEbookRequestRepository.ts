import type { SafePatronUser } from "../koha/kohaTypes.js";
import { prisma } from "../db/prisma.js";
import type {
  EbookMappingResolver,
  LocalRequestShadowRepository,
  PortalRequestShadow,
} from "../services/kohaBackedEbookRequestService.js";

const includeRequest = {
  ebook: true,
  issue: { include: { ebook: true } },
} as const;

interface ShadowDatabase {
  ebook: {
    findUnique(args: unknown): Promise<{
      id: string;
      kohaBiblioId: number;
    } | null>;
  };
  ebookAccessRequest: {
    findUnique(args: unknown): Promise<PortalRequestShadow | null>;
    findFirst(args: unknown): Promise<PortalRequestShadow | null>;
    create(args: unknown): Promise<PortalRequestShadow>;
  };
}

export function createPrismaEbookMappingResolver(
  database: ShadowDatabase = prisma as unknown as ShadowDatabase,
): EbookMappingResolver {
  return {
    async resolve(ebookId) {
      const ebook = await database.ebook.findUnique({
        where: { id: ebookId },
        select: { id: true, kohaBiblioId: true },
      });
      if (!ebook) return null;
      return {
        ebookId: ebook.id,
        biblioId: ebook.kohaBiblioId,
        valid: Number.isSafeInteger(ebook.kohaBiblioId) && ebook.kohaBiblioId > 0,
      };
    },
  };
}

export const prismaEbookMappingResolver = createPrismaEbookMappingResolver();

function patronNumber(user: SafePatronUser) {
  const patronId = Number(user.kohaPatronId);
  if (!Number.isSafeInteger(patronId) || patronId <= 0) {
    throw new Error("The authenticated patron snapshot is invalid.");
  }
  return patronId;
}

export function createPrismaRequestShadowRepository(
  authenticatedPatron: SafePatronUser,
  database: ShadowDatabase = prisma as unknown as ShadowDatabase,
): LocalRequestShadowRepository {
  const authenticatedPatronId = patronNumber(authenticatedPatron);
  return {
    findByPortalRequestId: portalRequestId =>
      database.ebookAccessRequest.findUnique({
        where: { id: portalRequestId },
        include: includeRequest,
      }) as Promise<PortalRequestShadow | null>,
    findPendingByPatronAndEbook: (patronId, ebookId) =>
      database.ebookAccessRequest.findFirst({
        where: {
          kohaPatronId: patronId,
          ebookId,
          status: "PENDING",
        },
        include: includeRequest,
        orderBy: { requestedAt: "desc" },
      }),
    async createPending(input) {
      if (input.patronId !== authenticatedPatronId) {
        throw new Error("The request patron does not match the authenticated patron.");
      }
      return database.ebookAccessRequest.create({
        data: {
          id: input.portalRequestId,
          ebookId: input.ebookId,
          kohaPatronId: input.patronId,
          patronCardnumberSnapshot: authenticatedPatron.cardnumber,
          patronNameSnapshot: `${authenticatedPatron.firstname} ${authenticatedPatron.surname}`.trim() || null,
          patronCategoryCodeSnapshot: authenticatedPatron.categoryCode || null,
          departmentSnapshot: authenticatedPatron.department || null,
          branchCodeSnapshot: authenticatedPatron.branchCode || null,
          requestedAt: input.requestedAt,
        },
        include: includeRequest,
      });
    },
    isUniqueConstraintError: error =>
      typeof error === "object"
      && error !== null
      && "code" in error
      && error.code === "P2002",
  };
}
