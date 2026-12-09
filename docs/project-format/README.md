# Project Format Documentation

Store `.axp` container specifications, schema version policy, and migration records here.

The `.axp` storage layer uses SQLite in `WAL` mode (`application_id = 0x4158554d`) via `better-sqlite3`, verified across Node.js and Electron runtimes with atomic creation, online `db.backup()` snapshots, `Save Copy As`, backup/restore validation, and crash-recovery rollback tests. Domain entity tables remain gated on the engineering decisions in `../decisions/open-decisions.md`.
