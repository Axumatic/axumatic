# Database adapter

This package currently contains an internal SQLite proof of concept, not the production `.axp` schema. Run `pnpm poc:project` to check WAL-consistent online backup, Save As, a sample embedded BLOB, restore, migration, move/reopen, and forced-process-exit recovery. better-sqlite3 13.2.0 passed the proof under both Node 26.13.1 and Electron 45.6.1 on Windows. Its prebuilt N-API binary avoids a local source compilation for this tested target. Application code must not copy active WAL databases as a backup.
