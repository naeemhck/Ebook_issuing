# Koha 26.05 Upload storage investigation

Date: 2026-07-12

Status: **Phase 1 complete only to the extent possible from this workstation. Architecture replacement is blocked pending the live proof in Phase 2.** No portal storage code, schema, route, UI, migration, or stored PDF was changed.

## Investigation boundary

The portal is configured for `http://192.168.133.129:8080/api/v1`, but that host refused TCP connections during this investigation. There is no Koha source tree, Koha package installation, `koha-conf.xml`, or usable WSL distribution in this workspace. Consequently, the installed instance's version, OpenAPI document, database metadata, HTTP authentication behavior, and byte-range behavior could not be observed directly.

The findings below are therefore split into:

- **Source/documentation confirmed:** behavior present in current Koha documentation, generated Perl API documentation, and the published REST documentation.
- **Local proof required:** facts that must be repeated against the university's exact Koha 26.05 instance before implementation.

This distinction is important: this report does **not** assert that a stock REST upload-file endpoint exists.

## Findings

### Upload workflow and permanence

1. Staff use **Tools > Additional tools > Upload**. Access requires the `tools.upload_general_files` permission (or `superlibrarian`). Managing files additionally requires `tools.upload_manage`.
2. Permanent categories are authorized values in category `UPLOAD`. Selecting one supplies the upload category code.
3. An upload without such a category is temporary. Koha documentation warns that temporary uploads are removed on server restart. A categorized upload is registered as permanent.
4. The upload form accepts a `public` choice. Public means the file may be retrieved through the OPAC retrieval script. It is not an access-policy or lending control.
5. The upload is represented by a row in `uploaded_files`, and the bytes are stored below Koha's configured `upload_path`. The portal must never persist the `dir` value or the absolute path.

### Identifiers and stored reference

The `uploaded_files` record has these relevant fields:

| Field | Meaning | Portal suitability |
|---|---|---|
| `id` | Auto-increment database primary key; this is the Upload ID returned by the uploader | Preferred plugin-facing opaque identifier if the plugin contract adopts it |
| `hashvalue` | Koha-generated hash used in retrieval/link URLs and as part of the on-disk name; it is an identifier, not an authorization secret | Existing cataloguing/OPAC reference; acceptable only behind portal authorization |
| `filename` | Original client filename | Safe metadata cache after sanitizing for display |
| `uploadcategorycode` / category | Selected `UPLOAD` authorized value and permanent storage category | Use to restrict a future eBook-only plugin route |
| `public` | Whether OPAC retrieval is allowed | Must be false for controlled lending |
| `permanent` | Whether the upload is persistent rather than temporary | Must be true |
| `filesize` | Recorded byte length | Safe metadata cache |
| `dir` | Koha internal storage directory/category reference | Never return to or store in the portal |
| `owner` | Uploading staff patron ID | Koha-internal audit metadata |

Koha's uploader documentation says successful uploads return comma-separated database IDs. The current uploader implementation derives a hash, stores the physical name as `<hashvalue>_<filename>` beneath the relevant directory, and creates the `uploaded_files` row. Hash length/algorithm has changed over Koha's history, so the portal must treat `hashvalue` as an opaque string and not recompute it.

### Cataloguing association

Koha uses the cataloguing value-builder plugin named `upload.pl`. It is configured on MARC21 `856$u` (or UNIMARC `256$u`) in a bibliographic framework. The cataloguer can upload or select an existing upload, and the plugin writes a URL of this form into the MARC subfield:

```text
<OPACBaseURL>/cgi-bin/koha/opac-retrieve-file.pl?id=<hashvalue>
```

Thus the stock biblio-to-file association is a MARC URL containing the upload `hashvalue`; it is not a foreign key from `uploaded_files` to `biblio`. A future integration must parse and compare this field server-side (preferably inside Koha), use exact host/path/query matching, and reject arbitrary external 856 URLs. It must also define how multiple 856 fields and replacement/versioning are handled.

### Retrieval and authentication

There are two distinct stock behaviors:

- `opac-retrieve-file.pl?id=<hashvalue>` is the OPAC route. Koha's module documentation explicitly states that the `public` flag allows retrieval via OPAC. Therefore this route is suitable only for `public=1` uploads. It is a permanent, shareable URL and is unacceptable for controlled lending.
- The staff Upload tool can locate records and download through authenticated staff CGI behavior using the upload record ID. This is staff-session functionality, not a documented OAuth2 REST resource and not an appropriate stable server-to-server contract for the portal.

The published Koha REST API documentation was searched for upload-file resources, `uploaded_files`, `hashvalue`, and upload retrieval. No Upload-tool metadata, upload, or binary download resource was found. Because the configured local OpenAPI document was unreachable, the final local-negative check remains outstanding; nevertheless, no stock REST solution is presently confirmed.

### HTTP Range, GET, and HEAD

No documented single-range contract was found for `opac-retrieve-file.pl` or the staff Upload CGI download. Koha's uploader example opens a file handle, emits normal HTTP headers, and writes the file sequentially. That is not evidence of `Range` parsing, `206 Partial Content`, `Content-Range`, `HEAD`, or `416` handling.

Therefore:

- Range support: **not confirmed; treat as unsupported until live curl tests prove otherwise**.
- HEAD support: **not confirmed**.
- Large-file streaming: sequential CGI output is indicated, but it does not satisfy the required range contract.

## Phase 1 decision matrix

| Requirement | Stock Koha result | Gate result |
|---|---|---|
| Upload through Koha | Yes, staff Upload tool | Pass |
| Permanent non-public upload | Yes, categorized upload with public unchecked | Pass, live confirmation required |
| Stable identifier | Upload row `id`; MARC/OPAC uses opaque `hashvalue` | Pass |
| Biblio association | MARC 856$u URL containing hash | Pass, but must be validated explicitly |
| Official OAuth2 metadata endpoint | Not found/confirmed | Fail |
| Official OAuth2 non-public binary endpoint | Not found/confirmed | Fail |
| Least-privilege service permission for binary retrieval | No stock REST permission/route confirmed | Fail |
| GET and HEAD | Not documented for required authenticated use | Fail |
| Single byte ranges and 416 | Not documented or proven | Fail |
| No permanent public URL | OPAC route fails this condition | Fail |

**Provisional integration choice: Option B, a custom Koha REST plugin.** This choice becomes final only after the local OpenAPI and Phase 2 tests confirm the negative stock-REST finding. Option A must be selected instead if the exact installation exposes a supported endpoint meeting every gate. Option C remains tightly coupled and not recommended.

The plugin should use an opaque upload reference (prefer the numeric upload ID in its external contract), load the record through Koha's object layer, require `permanent=1`, `public=0`, the approved eBook upload category, PDF MIME/signature policy, and an exact association to the requested biblio's MARC 856$u hash. It must implement authenticated OAuth2 GET/HEAD and one byte range without revealing `dir`, paths, tokens, or a reusable public URL. A dedicated least-privilege plugin permission must be defined and assigned only to the portal service account; stock `upload_general_files` and `upload_manage` are staff-tool permissions and should not automatically grant portal download access.

## Required local checks before Phase 2

Run these on, or with access to, the Koha server. They are read-only except for the deliberate test upload and MARC edit in the following section.

1. Confirm the installed release from **About Koha** and record the full version/build.
2. Inspect the local OpenAPI document exposed by that instance and search route keys/descriptions for `upload`, `uploaded_file`, `hashvalue`, and binary/file responses.
3. Inspect the installed versions of `Koha/Uploader.pm`, `Koha/UploadedFile.pm`, `tools/upload.pl`, `tools/upload-file.pl`, `cataloguing/value_builder/upload.pl`, and `opac/opac-retrieve-file.pl`.
4. Inspect `upload_path` in `koha-conf.xml` without copying its value into the portal or this report.
5. Through supported Koha administration/read-only database metadata tooling, confirm the `uploaded_files` schema. Do not give Prisma or the portal Koha database credentials and do not modify rows directly.
6. Record the exact permission checks in the installed CGI scripts and any candidate REST controller.

## Phase 2 manual proof of concept

Use a tiny project-owned PDF containing only text such as "Koha portal storage proof". Do not use a copyrighted book.

### A. Create and link the test upload

1. In **Administration > Authorized values**, select category `UPLOAD`. If absent, create it, then add an eBook-specific value such as `EBOOK_PDF` with a clear description. This requires `manage_auth_values` or `superlibrarian`.
2. In **Tools > Additional tools > Upload**, select the test PDF, choose `EBOOK_PDF`, leave **Allow public downloads** unchecked, and upload. This requires `upload_general_files`.
3. Record both the displayed Upload ID and `hashvalue`; handle the hash as an identifier, not a secret.
4. Search the Upload tool and verify filename, category, size, permanent status, and non-public status.
5. Ensure the bibliographic framework's MARC 856$u uses the `upload.pl` value builder. Edit one test biblio, select the uploaded file through the plugin, save, and inspect the resulting 856$u.
6. Verify that 856$u contains the expected OPAC retrieval path and the exact recorded hash, and that no unrelated upload is linked.

### B. OPAC exposure tests

Use a logged-out/private browser and curl against the actual OPAC base URL:

```bash
curl -i "https://KOHA-OPAC/cgi-bin/koha/opac-retrieve-file.pl?id=HASH"
curl -i -H "Range: bytes=0-1023" "https://KOHA-OPAC/cgi-bin/koha/opac-retrieve-file.pl?id=HASH"
curl -I "https://KOHA-OPAC/cgi-bin/koha/opac-retrieve-file.pl?id=HASH"
```

Expected safety result for the non-public upload: no PDF bytes and no publicly usable redirect. Also inspect the OPAC biblio display: it must not offer an anonymous working download. If the MARC 856 link is visibly rendered but fails on access, record that leakage; the future workflow may need a non-public association representation that does not advertise a dead/direct URL.

### C. Candidate official integration tests

Only if the local OpenAPI identifies a candidate endpoint, obtain an OAuth2 token for a dedicated test service account and run all of the following. Do not paste the token into logs or commit it.

```bash
# Valid service authentication
curl -i -H "Authorization: Bearer $TOKEN" "CANDIDATE_URL"

# No authentication
curl -i "CANDIDATE_URL"

# Invalid authentication
curl -i -H "Authorization: Bearer invalid" "CANDIDATE_URL"

# Single byte range
curl -i -H "Authorization: Bearer $TOKEN" -H "Range: bytes=0-1023" "CANDIDATE_URL"

# Unsatisfiable range
curl -i -H "Authorization: Bearer $TOKEN" -H "Range: bytes=999999999-" "CANDIDATE_URL"

# HEAD
curl -I -H "Authorization: Bearer $TOKEN" "CANDIDATE_URL"
```

Required results are: valid request returns the intended non-public file; missing/invalid auth returns 401/403 without bytes; range returns 206 with correct `Content-Range`, `Content-Length`, and `Accept-Ranges: bytes`; impossible range returns 416 with `Content-Range: bytes */<size>`; HEAD mirrors GET headers without a body; no response reveals an internal path or permanent public URL; and the account lacks unrelated staff powers.

Repeat the authenticated request with (1) a valid upload associated to another biblio, (2) a public upload, (3) a temporary upload, and (4) a non-PDF upload. Each must be rejected by the intended controlled-lending contract.

### Stop/go rule

Do **not** change the Prisma model, add `KohaFileService`, alter the librarian UI, disable multipart upload, or remove local storage until this proof is recorded. Proceed to Option A only if every official-endpoint requirement passes. If no such endpoint exists or any requirement fails, implement and prove Option B inside Koha first. Preserve the current Step 3 local-storage implementation and all existing files until a later, explicitly confirmed migration and cleanup.

## Sources consulted

- Koha manual, Upload tool and permissions: https://koha-community.org/manual/25.05/en/html/tools.html
- Koha manual, cataloguing upload value builder: https://koha-manual-screenshots-wip.koha-community.org/manual/en/html/valuebuilder.html
- Koha generated API documentation, `Koha::Uploader`: https://perldoc.koha-community.org/Koha/Uploader.html
- Koha generated schema documentation, `uploaded_files`: https://perldoc.koha-community.org/Koha/Schema/Result/UploadedFile.html
- Published Koha REST documentation: https://api.koha-community.org/

