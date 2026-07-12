import { PrismaClient } from "@prisma/client";

const globalPrisma = globalThis as unknown as { portalPrisma?: PrismaClient };
export const prisma = globalPrisma.portalPrisma ?? new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });
if (process.env.NODE_ENV !== "production") globalPrisma.portalPrisma = prisma;
export async function verifyDatabase() { await prisma.$queryRaw`SELECT 1`; }
export async function disconnectDatabase() { await prisma.$disconnect(); }
