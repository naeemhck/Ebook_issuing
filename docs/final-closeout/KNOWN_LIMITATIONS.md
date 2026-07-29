# Known Limitations

[Back to the documentation index](../../README.md)

- Automatic expiry is intentionally disabled in the accepted production configuration.
- Protected files are available for online reading only; download remains blocked.
- Portal actions depend on both portal and plugin feature settings.
- Catalogue availability cannot be confirmed when the authoritative content service is unavailable or cannot authenticate.
- Digital lifecycle reporting depends on plugin data and catalogue linkage; it does not infer digital loans from native Koha issues.
- A bibliographic record without an applicable item-type mapping may be absent from an item-type-filtered result.
- Environment files, logs, backups, database exports, protected-content paths, and patron data are private operational artifacts and are not included in the public release.
