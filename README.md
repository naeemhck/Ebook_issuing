# Koha-integrated eBook portal

React 19, Vite, TypeScript, and Express portal for Koha 26.05 bibliographic and patron integration. Node.js 20 or newer is required.

## Install and run

1. Run `npm install`.
2. Copy `.env.example` to `.env` and replace placeholders locally. Never commit `.env`.
3. Run `npm run dev`.

Required configuration: `KOHA_API_URL` and a 16+ character `SESSION_SECRET`. Real mode also requires `KOHA_CLIENT_ID` and `KOHA_CLIENT_SECRET`. Optional settings include `PORT`, `SESSION_COOKIE_NAME`, `KOHA_PATRON_VERIFY_PATH`, `KOHA_ADMIN_VERIFY_PATH`, and `TRUST_PROXY`.

For simulated development set `KOHA_USE_SIMULATED=true`; patrons include `student123` / `password`, and the librarian is `librarian` / `password`. For real Koha set it to `false` and provide an OAuth2 client ID and secret. Start the portal, sign in as a librarian, then use `GET /api/admin/koha/health` (or the browser/network inspector while opening connection status) to test service connectivity.

## Authentication

Patron login first uses the OAuth2 service account to locate the patron by `cardnumber`, then `userid`, obtains the real `patron_id`, and verifies the submitted password with HTTP Basic against `KOHA_PATRON_VERIFY_PATH`. Librarian login uses the librarian's own HTTP Basic credentials against `KOHA_ADMIN_VERIFY_PATH`; it never compares them to OAuth client credentials. Successful logins regenerate an HTTP-only server session. The browser restores identity using `/api/auth/me`.

The default patron path `/public/patrons/{patronId}/holds` and librarian path `/patrons?_per_page=1` are configurable adapters. They must be confirmed against the local Koha 26.05 OpenAPI document and the permissions of the real test accounts. This development environment did not provide access to that document, so live authentication has not been claimed as verified.

## Local Koha 26.05 checklist

- Open the Koha REST API Swagger/OpenAPI document and confirm both verification endpoints return 2xx for valid credentials and non-2xx for invalid credentials.
- Confirm the OAuth client can search patrons and fetch biblios.
- Confirm a limited staff account can access the configured librarian verification endpoint; 403 is intentionally rejected.
- Log in as a real patron and verify `/api/auth/me` contains the expected safe patron mapping.
- Log in as a librarian and call `/api/admin/koha/health`; confirm no token or secret is returned.

## Validation

Run `npm run lint`, `npm test`, and `npm run build`.

The JSON datastore, Express MemoryStore, base64 upload, and in-memory reader tokens are development-only. PostgreSQL-backed persistence, production session storage, multipart/object storage, and the real PDF.js reader belong to later phases. PostgreSQL and PDF.js are intentionally not implemented here.
