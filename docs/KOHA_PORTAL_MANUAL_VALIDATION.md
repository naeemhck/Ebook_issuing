# Koha portal manual validation

Use only the project-owned synthetic PDF already mapped to Koha biblio 1/upload 2. Do not change the plugin, mapping, upload, database credentials, or OAuth service account during this validation.

1. Apply portal migrations with `npx.cmd prisma migrate deploy` and confirm `npx.cmd prisma migrate status` reports current.
2. Set `PDF_STORAGE_MODE=koha` only in the backend process environment. Restart the portal; do not expose this as a frontend control.
3. Sign in as the intended test patron and open `/ebooks/access?biblioId=1` (the frontend also accepts the existing `?biblio_id=1` MARC link form).
4. Confirm safe metadata appears automatically and no upload ID, path, content URL, token, or OAuth data appears in DevTools.
5. Issue the eBook through the existing student workflow and open the existing PDF.js reader.
6. In DevTools Network, confirm the browser calls only `/api/reader/{issueId}/document`; it must not call the Koha host.
7. Confirm full GET is 200 with `application/pdf`, exact `Content-Length`, and security/cache headers.
8. Confirm HEAD is 200 with the same representation headers and no response body.
9. Confirm a valid single range is 206 with exact `Content-Range`, `Content-Length`, and decoded byte count.
10. Confirm an invalid, suffix, multi-range, reversed, CR/LF, and overlong Range is rejected safely; supported-but-unsatisfiable ranges preserve `Content-Range: bytes */30097`.
11. Return the issue and confirm later token/document requests are denied. Repeat after forced expiry.
12. Confirm a second patron cannot request a token, read the document, or read/update progress for the first patron's issue.
13. Confirm no new file appears under `PDF_STORAGE_ROOT`, `PDF_TEMP_ROOT`, `protected-ebooks`, public assets, or PostgreSQL.
14. Confirm the librarian console has no eBook inventory/upload/mapping control in Koha mode and legacy file-management endpoints return the controlled disabled response.
15. Confirm no `Authorization` header sent to Koha, OAuth token, client ID/secret, `Set-Cookie`, internal Koha URL, or filesystem path appears in browser responses or logs.

Automated commands:

```powershell
npx.cmd prisma validate
npx.cmd prisma migrate status
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

The repository includes `scripts/validateKohaEbookContent.ts` for a secret-safe backend-only upstream probe. It prints statuses, policy metadata, selected headers, and byte counts—not tokens or PDF bytes.
