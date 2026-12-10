# Open decisions and proof-of-concept gates

Do not freeze the affected schema, interface, or release promise until the listed evidence is recorded. Decision owners should include the product owner and, for engineering semantics, an engineering reviewer.

| ID | Topic | Status | Required evidence / decision |
|---|---|---|---|
| OD-001 | Canonical units and coordinate convention | ACCEPTED (`ADR-0002`) | Canonical `.axp` units locked to `mm`, `kg`, `MPa`, `rad` with right-handed `Frame3D`, explicit tolerances (`1e-6 mm` linear, `1e-4 mm` fit, `1e-9 rad` angular), and Ethiopian-aware `UnitAndDraftingPreferences` configurable at Project Creation and in Project/App Settings. |
| OD-002 | SQLite Node driver and WAL snapshots | ACCEPTED | `better-sqlite3` 13.2.0 verified with WAL mode, read-only `application_id` probe, `BEGIN IMMEDIATE` transactions, and online `db.backup()` snapshots (`@axumatic/data-database`). |
| OD-003 | `.axp` format and attachment storage | CANDIDATE | Prototype stores a 256 KiB BLOB and verifies checksum/size after snapshot and restore. This is not an attachment policy or schema decision. Measure BLOB limits/retrieval and representative project sizes; decide whether imported attachments are needed in Phase 1. |
| OD-004 | Isolated-footing supported cases | IN PROGRESS (`ADR-0004`, `ADR-0005`) | Shared geometry, bar zoning, mandrel envelope checks, canonical bar-mark deduplication (`ADR-0004`), and dual BBS cut-length methods (`ADR-0005`) approved; full isolated-footing module fixtures follow in Stage 4. |
| OD-005 | DXF implementation and target CAD | ACCEPTED (`ADR-0003`) | Selected `nasjidwg` `0.19.0` (`MIT`, zero runtime deps, neutral `Drawing` AST, `$INSUNITS` support) in `@axumatic/exchange-dxf`; CAD fixture suite tracks target-application round-trips. |
| OD-006 | Desktop bundler | ACCEPTED | `electron-vite` 6.0.0 / Vite 8.4.1 builds Electron 45.6.1 main/preload and React 19.3.1 renderer with `axumatic://` protocol serving and strict CSP. |
| OD-007 | Workspace boundaries tooling | ACCEPTED | Enforced package dependency boundaries across `@axumatic/engineering-*` (zero UI/Electron/SQLite/CAD imports) and adapter packages, verified via automated boundary tests. |
| OD-008 | 2D/3D viewers | ACCEPTED (`ADR-0003`) | Selected `dxf-render` `1.7.2` + `three` `0.187.0` (`MIT`) in `@axumatic/viewer-2d` and `three` `0.187.0` (`MIT`) in `@axumatic/viewer-3d`. |
| OD-009 | PDF/Excel tooling | ACCEPTED (`ADR-0003`) | Selected `exceljs` `4.4.0` (`MIT`) in `@axumatic/exchange-excel` and `pdf-lib` `1.17.1` + `pdfkit` `0.21.0` (`MIT`) in `@axumatic/exchange-pdf`. |
| OD-010 | Benchmark environment | OPEN | Declare minimum Windows PC profile and small/typical/stress project fixture sizes; then establish numeric thresholds. |
| OD-011 | Engineering fixture module | IN PROGRESS (`ADR-0006`) | Non-shipping `engineering-fixture-plate` fixture in `@axumatic/platform-application` proves registration, persistence envelope, task/provenance flow, deterministic output, and no footing-specific core branch via automated tests; final fixture sign-off by decision owners pending. |

