# Frontend synchronization rollback

The frontend reads storage capability only from the authenticated backend status response. It has no storage-mode switch and no `VITE_` Koha configuration.

Run the reviewed Koha mode:

```powershell
$env:PDF_STORAGE_MODE = "koha"
npm.cmd run dev
```

Return to the explicit protected-local rollback:

```powershell
$env:PDF_STORAGE_MODE = "local"
npm.cmd run dev
```

Local mode restores the existing librarian inventory/upload UI only when the backend confirms `pdfStorageMode: local`. It does not delete or modify local files, shadow rows, issues, progress, or Koha data. Never implement browser-selected fallback or a Vite storage-mode variable.

If a frontend rollback is required, revert only the frontend synchronization commit/files after preserving current work. Do not revert or edit the applied Prisma migration, backend Koha proxy, reader security checks, Koha plugin, mappings, or files.
