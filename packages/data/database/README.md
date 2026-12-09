# Database Adapter (`@axumatic/data-database`)

SQLite-backed `.axp` project storage engine built on `better-sqlite3` with Write-Ahead Logging (`WAL`).

## Guarantees

- **Read-only signature & schema probe:** Verifies SQLite header, `application_id` (`0x4158554d`), schema compatibility, and required tables before opening a database in read-write `WAL` mode.
- **Atomic file operations:** `create`, `backup`, `saveAs`, and `restore` stage to temporary files, verify `PRAGMA integrity_check = ok`, clean up stale WAL/SHM sidecars, and atomically rename into place.
- **Immediate write transactions:** `ProjectDatabase.transaction()` executes under `BEGIN IMMEDIATE` to prevent mid-transaction lock upgrades.

Run automated storage verification with:

```powershell
pnpm --filter @axumatic/data-database test
```
