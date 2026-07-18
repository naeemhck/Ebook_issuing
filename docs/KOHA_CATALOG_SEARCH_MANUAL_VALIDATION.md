# Koha catalogue search manual validation

Run from `D:\Library_project` in a correctly configured PowerShell process:

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

Do not record credentials, cookies, OAuth tokens, raw Authorization headers, or internal file paths.

## Workflow

1. Sign in with the approved student test account and refresh; confirm the session restores.
2. Confirm fewer than two characters makes no `/api/catalog/search` request.
3. Search the exact title of mapped Biblio 1, then part of its title, author, and ISBN where populated.
4. Confirm requests use only `GET /api/catalog/search?q=...&page=1&limit=12` on the portal origin and include the portal cookie.
5. Confirm Biblio 1 appears and ordinary/unmapped/invalid Koha records do not.
6. Enter a new query quickly. Confirm the earlier request is cancelled or ignored and cannot replace the latest results.
7. Press Enter for immediate search and use Clear to reset the field.
8. Select the result. Confirm the portal calls `/api/ebooks/access?biblioId=1`, shows detail loading, and renders only after authoritative metadata succeeds.
9. Issue the eBook, open the PDF.js reader, return to catalogue, search again, and confirm current loan behavior remains correct.
10. Test no results, Koha OAuth denial, Koha unavailable, and timeout. Confirm safe 404/502/503/504 messages and no local fallback.
11. Restore Koha and use Try again. Confirm one safe GET recovers results.
12. Logout and confirm search returns 401 and the portal returns safely to sign in.

## Network/security inspection

Confirm the browser never requests:

- `192.168.133.129:8080`;
- `/api/v1/biblios` directly;
- the plugin metadata/content URL directly;
- an OAuth token endpoint.

Confirm responses, rendered DOM, console, and browser storage contain no OAuth token/client secret, Koha base URL, upload ID/path, SHA-256, raw MARC, or permanent PDF URL.

## Responsive and keyboard review

At 360px, 768px, 1024px, and desktop widths, confirm the search field, Clear control, results, status messages, and View/detail action remain usable without page overflow. Tab through the search and result list, press Enter to search, and verify visible focus.

Record browser/version, sanitized portal paths/statuses, mapped test biblio ID, and screenshots. Do not mark live search complete without this browser workflow.

