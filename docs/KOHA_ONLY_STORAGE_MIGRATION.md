# Koha-only protected eBook storage

Protected eBook content is stored and managed in Koha. The portal does not
maintain a local protected-PDF storage mode. It validates the current Koha
mapping and streams authorized content through the same-origin reader endpoint.

`PDF_STORAGE_MODE=koha` is required during startup. `local`, missing, or invalid
values are rejected; there is no automatic fallback.

Migration `20260718120000_remove_local_pdf_storage` suspends legacy `LOCAL`
eBook rows before removing local-only database columns. Existing loans, access
requests, progress, returns, expiry state, and audit records are preserved, but
reader access remains denied until the biblio has a current private, permanent,
active `EBOOK_PDF` upload that passes Koha metadata validation. Librarians must
remap affected records through the approved Koha workflow. Local files are not
uploaded, converted, or trusted by the migration.

The native Koha-hosted approval page remains future work.
