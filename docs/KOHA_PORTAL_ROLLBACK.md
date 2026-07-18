# PDF storage-mode rollback

The modes are explicit and never fall back to one another.

Switch a reviewed backend deployment to Koha-backed delivery:

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

Rollback to protected local storage:

```powershell
$env:PDF_STORAGE_MODE = "local"
npm.cmd run dev
```

For a managed production service, set the equivalent backend-only environment variable in its service manager and restart that service using the deployment's normal procedure. Do not put the switch in Vite/client configuration.

Rollback does not delete Koha shadow rows, local PDFs, uploads, mappings, issues, sessions, or progress. Local mode uses the pre-existing `PdfStorageService`; Koha mode ignores local files. A local shadow without a locally uploaded file remains unavailable in local mode, which is intentional—there is no silent cross-mode fallback.
