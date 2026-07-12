import { prisma, disconnectDatabase } from "../server/db/prisma.js";
async function seed(){if(process.env.KOHA_USE_SIMULATED!=="true")throw new Error("Seed is allowed only when KOHA_USE_SIMULATED=true.");await prisma.ebook.upsert({where:{kohaBiblioId:101},update:{},create:{kohaBiblioId:101,titleCache:"Introduction to Software Engineering",authorCache:"Ian Sommerville",storageKey:"seed-101.pdf",loanDays:7,maxConcurrentLoans:1,status:"ACTIVE",createdBy:"simulation-seed"}});}
seed().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(disconnectDatabase);
