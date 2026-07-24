import { PrismaClient, IssueAuthority, IssueStatus } from "@prisma/client";

const prisma = new PrismaClient();
const results = [];

function ok(name, cond, detail = "") {
  results.push({ name, ok: !!cond, detail });
  if (!cond) throw new Error(`FAIL ${name}: ${detail}`);
}

async function main() {
  const marker = `phase3b-verify-${Date.now()}`;
  const ebook = await prisma.ebook.create({
    data: {
      kohaBiblioId: 910000 + Math.floor(Math.random() * 1000),
      titleCache: marker,
      authorCache: "Verify",
      status: "ACTIVE",
      createdBy: marker
    }
  });

  const localA = await prisma.ebookIssue.create({
    data: {
      ebookId: ebook.id,
      kohaPatronId: 50,
      expiresAt: new Date(Date.now() + 86400000),
      status: IssueStatus.ACTIVE
    }
  });
  ok("default_authority_local", localA.authority === IssueAuthority.LOCAL);
  ok("legacy_plugin_loan_null", localA.pluginLoanId === null);
  ok("local_uuid_present", typeof localA.id === "string" && localA.id.length > 10);

  const localB = await prisma.ebookIssue.create({
    data: {
      ebookId: ebook.id,
      kohaPatronId: 51,
      expiresAt: new Date(Date.now() + 86400000),
      authority: IssueAuthority.LOCAL,
      pluginLoanId: null
    }
  });
  ok("multiple_null_plugin_loan_ids", localA.pluginLoanId === null && localB.pluginLoanId === null);

  let duplicateRejected = false;
  await prisma.ebookIssue.create({
    data: {
      ebookId: ebook.id,
      kohaPatronId: 52,
      expiresAt: new Date(Date.now() + 86400000),
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 424242,
      pluginRequestId: 7,
      rowVersion: 1,
      status: IssueStatus.ACTIVE
    }
  });
  try {
    await prisma.ebookIssue.create({
      data: {
        ebookId: ebook.id,
        kohaPatronId: 53,
        expiresAt: new Date(Date.now() + 86400000),
        authority: IssueAuthority.KOHA_PLUGIN,
        pluginLoanId: 424242
      }
    });
  } catch {
    duplicateRejected = true;
  }
  ok("duplicate_plugin_loan_id_rejected", duplicateRejected);

  const pluginB = await prisma.ebookIssue.create({
    data: {
      ebookId: ebook.id,
      kohaPatronId: 54,
      expiresAt: new Date(Date.now() + 86400000),
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 424243,
      status: IssueStatus.RENEWAL_PENDING,
      rowVersion: 3,
      expiredAt: null
    }
  });
  ok("renewal_pending_persisted", pluginB.status === IssueStatus.RENEWAL_PENDING);
  ok("row_version_persisted", pluginB.rowVersion === 3);

  const due = new Date("2026-08-07T17:27:14.000Z");
  const expiredAt = new Date("2026-08-08T00:00:00.000Z");
  const timed = await prisma.ebookIssue.create({
    data: {
      ebookId: ebook.id,
      kohaPatronId: 55,
      expiresAt: due,
      expiredAt,
      authority: IssueAuthority.KOHA_PLUGIN,
      pluginLoanId: 424244,
      status: IssueStatus.EXPIRED
    }
  });
  ok("expires_at_independent", timed.expiresAt.toISOString() === due.toISOString());
  ok("expired_at_independent", timed.expiredAt?.toISOString() === expiredAt.toISOString());

  let localWithPluginRejected = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO ebook_issues (id, ebook_id, koha_patron_id, expires_at, status, authority, plugin_loan_id, created_at, updated_at)
       VALUES ($1, $2, 56, NOW() + interval '1 day', 'ACTIVE', 'LOCAL', 999001, NOW(), NOW())`,
      crypto.randomUUID(),
      ebook.id
    );
  } catch {
    localWithPluginRejected = true;
  }
  ok("check_rejects_local_with_plugin_loan_id", localWithPluginRejected);

  let pluginWithoutIdRejected = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO ebook_issues (id, ebook_id, koha_patron_id, expires_at, status, authority, plugin_loan_id, created_at, updated_at)
       VALUES ($1, $2, 57, NOW() + interval '1 day', 'ACTIVE', 'KOHA_PLUGIN', NULL, NOW(), NOW())`,
      crypto.randomUUID(),
      ebook.id
    );
  } catch {
    pluginWithoutIdRejected = true;
  }
  ok("check_rejects_plugin_without_plugin_loan_id", pluginWithoutIdRejected);

  // cleanup fixtures
  await prisma.ebookIssue.deleteMany({ where: { ebookId: ebook.id } });
  await prisma.ebook.delete({ where: { id: ebook.id } });

  console.log(JSON.stringify({ ok: true, checks: results.length }, null, 2));
}

main()
  .catch(error => {
    console.error(JSON.stringify({ ok: false, error: String(error?.message || error), checks: results }, null, 2));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
