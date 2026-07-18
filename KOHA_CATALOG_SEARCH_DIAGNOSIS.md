# Koha-backed catalogue search diagnosis

Date: 2026-07-14  
Branch: `v4-koha-backed-reader`

## Exact current frontend behavior

Typing in the student catalogue search field changes only the React `opacSearchQuery` string. The render then executes an in-memory filter over `ebooks`:

- title contains the lower-cased query; or
- author contains the lower-cased query.

Typing causes no HTTP request. There is no debounce, cancellation, pagination, stale-response protection, or server-side search contract.

The only catalogue request is the authenticated initialization call:

- Route: `GET /api/ebooks`
- Credentials: `include`, supplied centrally by `requestJson()`
- Response shape: a JSON array of portal `Ebook` serializer objects
- Current source: PostgreSQL portal `Ebook` rows returned by `ebookRepository.list()`

In Koha mode those rows are metadata-only shadow records. `syncKohaShadow()` creates or updates a shadow only after authoritative plugin metadata is resolved, such as through `GET /api/ebooks/access?biblioId=...`. Therefore an eBook that exists and is mapped in Koha but has never been resolved into the portal cannot appear in the current catalogue. An empty shadow table produces the safe response `[]`, and every search remains empty.

## Exact request during search

There is no request when the query changes. The frontend does not call an obsolete search route and does not have a response-shape mismatch; no portal search route exists yet.

The existing detail-resolution request is separate:

- Route: `GET /api/ebooks/access?biblioId=<positive integer>`
- Method: GET
- Authentication: patron session required
- Purpose: validate one known biblio through `KohaFileService.getMetadata()`, synchronize its shadow record, and return an authoritative portal eBook.

## Root cause

Koha catalogue discovery has not been integrated. The frontend filters only the current portal shadow array, and the backend `/api/ebooks` route lists only shadow records. Koha mode is therefore accidentally empty until a biblio has been discovered by another route.

## Installed Koha 26.05 search capability

Read-only SSH inspection of the installed Koha instance confirmed:

- OpenAPI file: `/usr/share/koha/api/v1/swagger/paths/biblios.yaml`
- Core route: `GET /api/v1/biblios`
- Controller: `Biblios#list`
- Operation ID: `listBiblio`
- Query parameters: `q`, `_match`, `_page`, `_per_page`, `_order_by`
- `_match` values: `contains`, `exact`, `starts_with`, `ends_with`
- Authorization: Koha `catalogue: "1"` permission
- JSON response: an array of API biblio representations
- Pagination totals: supplied by Koha's standard Objects helper response headers

Installed controller source at `/usr/share/koha/lib/Koha/REST/V1/Biblios.pm` constructs `Koha::Biblios`, prefetches `biblioitem`, applies the standard query parser, and serializes the result through `objects->to_api`. Installed field mappings confirm `biblionumber -> biblio_id`, `publicationyear -> publication_year`, and `publishercode -> publisher`. The standard query parser accepts JSON through `q` and supports validated DBIC logical operators; the browser must not be allowed to supply that JSON directly.

This is a supported REST route, not HTML scraping. It is distinct from Koha's OPAC/staff search pages.

## Required implementation

1. Add a server-side `KohaClient.searchBiblios()` method that constructs a fixed, encoded query over safe title/author/ISBN fields and calls the confirmed `/biblios` endpoint using the existing service OAuth token.
2. Add authenticated `GET /api/catalog/search?q=&page=&limit=` with strict query validation and mode isolation.
3. In Koha mode, retrieve a bounded candidate page and validate candidates through `KohaFileService.getMetadata()` with bounded concurrency. Treat mapping-not-found/invalid candidates as exclusions while preserving systemic OAuth/connectivity/timeout errors.
4. Return transient safe metadata without synchronizing hundreds of shadow records.
5. On result selection, call the existing `/api/ebooks/access` route to revalidate metadata and create/update the shadow before issue/detail actions.
6. In local mode, search the existing local portal catalogue only and never call Koha.
7. Replace the frontend local filter with debounced, cancellable portal search and explicit initial/loading/empty/error states.

No plugin, Koha database/mapping, Prisma migration, PDF content, reader token, issue ownership check, or range-streaming change is required.

