# Koha catalogue search implementation report

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`

## Root cause and previous behavior

The student search field performed only a case-insensitive in-memory title/author filter over `/api/ebooks`. That endpoint lists portal PostgreSQL eBook rows, which are metadata-only shadows in Koha mode. Biblios that had not already been resolved through the plugin metadata route were undiscoverable.

Full evidence is in `KOHA_CATALOG_SEARCH_DIAGNOSIS.md`.

## Confirmed Koha contract

Read-only inspection of installed Koha 26.05 confirmed core `GET /api/v1/biblios` in `/usr/share/koha/api/v1/swagger/paths/biblios.yaml`, operation `listBiblio`, controller `Biblios#list`. It supports `q`, `_match`, `_page`, `_per_page`, and `_order_by` and requires the Koha `catalogue` permission. The portal uses the existing backend OAuth service account; nothing is sent from the browser to Koha.

## Portal contract

`GET /api/catalog/search?q=<query>&page=1&limit=12`

- Patron session required.
- Query trimmed; 2–120 characters; control characters rejected.
- Page is a positive integer bounded to 10000.
- Limit is 1–25.
- Browser cannot submit raw Koha/DBIC query JSON.
- Safe result fields: biblio ID, title, author, ISBN, publication year, publisher, availability, and active-issue placeholder.
- No token, URL, upload ID/path, hash, MARC, raw record, or content route is returned.

## Mode isolation

- Koha mode calls the confirmed Koha catalogue endpoint and validates mappings using `KohaFileService`.
- Local mode searches existing portal eBook records and never calls Koha catalogue search.
- There is no automatic fallback or frontend mode selector.
- `/api/capabilities` exposes only the safe catalogue mode to an authenticated portal session.

## eBook filtering

The bounded Koha candidate page is checked through `KohaFileService.getMetadata()`. Existing metadata policy requires active, private, permanent `EBOOK_PDF`, MIME `application/pdf`, valid IDs/size, and valid optional SHA-256. Mapping-not-found, mapping-unavailable, content-invalid, and per-record metadata-invalid errors exclude that candidate. A systemic OAuth, permission, connection, or timeout failure is surfaced if no valid result can be produced.

Search does not request PDF content, create issues, store bytes, or synchronize shadow records. Selection calls the established `/api/ebooks/access?biblioId=` route, which revalidates plugin metadata and then creates/updates the shadow needed for detail and lending.

## Concurrency and timeout

- Candidate page limit: maximum 25.
- Metadata validation concurrency: 4 workers by default.
- Koha catalogue and metadata calls use the configured backend timeout.
- OAuth 401 receives the existing single token-refresh retry; no render loop or indefinite retry exists.
- Frontend catalogue requests debounce at 400ms, abort the superseded request, and use a sequence guard against stale results.

## Frontend experience

- Queries shorter than two characters do not call search.
- Enter submits immediately; Clear resets the query.
- Initial, searching, results, no-results, session-expired, permission, authentication, unavailable, and timeout messages are distinct.
- Search results preserve institutional branding and expose no technical Koha data.
- A selected transient result is not treated as authorization; detail resolution is authoritative.

## Files changed

- `server.ts`
- `server/koha/KohaClient.ts`
- `server/koha/kohaTypes.ts`
- `server/koha/kohaErrors.ts`
- `server/services/catalogSearchService.ts`
- `src/App.tsx`
- `src/api/portalApi.ts`
- `src/types.ts`
- `scripts/validateKohaCatalogSearch.ts`
- relevant backend/frontend tests
- diagnosis, contract matrix, this report, and manual-validation guide

## Security and regression scope

No Koha plugin, mapping, upload, database, Prisma migration, PDF storage, stream/range behavior, issue ownership rule, reader token, progress, return, or expiry implementation was changed. Search availability never grants reader access.

## Automated and live results

- `npx tsc --noEmit`: passed.
- `npx prisma validate`: passed.
- `npm test`: passed, 9 test files; 91 tests passed and 3 database-gated tests skipped.
- `npm run build`: passed. Vite retained its existing non-fatal large-chunk advisory.
- Production source/bundle scan found no Koha host, client secret, OAuth token, or direct `/api/v1/biblios` URL in browser code.
- Backend-only live validation reached the installed Koha catalogue through the server OAuth path. The safe query `Synthetic` completed with zero mapped eBook results; this confirms transport and response handling, not the presence of matching mapped content.
- `npx prisma generate` could not replace its Windows query-engine DLL because it was locked by a running process (`EPERM`). No Prisma schema or migration was changed by this work; generation remains an environment-level recheck after the process releases the DLL.
- Interactive browser validation was unavailable in this session. The required login, debounce/abort, selection, lending, refresh, return, reader-range, and responsive checks remain explicitly listed in `docs/KOHA_CATALOG_SEARCH_MANUAL_VALIDATION.md`; visual/live completion is not claimed.

## Remaining limitations

- Search totals describe the mapped results returned from the bounded candidate page, not a global count of every mapped Koha record.
- Active-issue metadata is intentionally left null in transient search results. Authoritative issue state is loaded only after selection through the established portal detail flow.
- A live positive-result browser check requires a known query matching at least one active mapped `EBOOK_PDF` record and valid patron credentials.
