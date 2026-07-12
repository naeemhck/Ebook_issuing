import { prisma } from "../db/prisma.js";
export const reportRepository = { issues:()=>prisma.ebookIssue.findMany({include:{ebook:true},orderBy:{issuedAt:"desc"}}), progress:()=>prisma.readingProgress.findMany({include:{issue:{include:{ebook:true}}},orderBy:{updatedAt:"desc"}}), downloads:()=>prisma.downloadLog.findMany({include:{issue:{include:{ebook:true}}},orderBy:{downloadedAt:"desc"}}) };
