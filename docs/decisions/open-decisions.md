# Open decisions and proof-of-concept gates

Do not freeze the affected schema, interface, or release promise until the listed evidence is recorded. Decision owners should include the product owner and, for engineering semantics, an engineering reviewer.

| ID | Topic | Status | Required evidence / decision |
|---|---|---|---|
| OD-001 | Canonical units and coordinate convention | OPEN | Approve canonical unit per dimension; origin, axes, handedness, transforms, precision, and operation-specific tolerances. |
| OD-002 | SQLite Node driver and WAL snapshots | CANDIDATE | better-sqlite3 13.2.0 passes all seven storage checks under Node 26.13.1 and Electron 45.6.1 on Windows with SQLite 3.54.1. Its prebuilt N-API binary works in the tested Electron runtime; record clean-install and representative project-size results before adoption. |
| OD-003 | `.axp` format and attachment storage | CANDIDATE | Prototype stores a 256 KiB BLOB and verifies checksum/size after snapshot and restore. This is not an attachment policy or schema decision. Measure BLOB limits/retrieval and representative project sizes; decide whether imported attachments are needed in Phase 1. |
| OD-004 | Isolated-footing supported cases | OPEN | Engineering reviewer approves input schema, geometry configurations, views, annotation conventions, schedules/BBS fields, expected results, and warning behavior. |
| OD-005 | DXF implementation and target CAD | OPEN | Select target applications/versions and pass entity, layer, unit, text/font, dimension, lineweight, extents, and round-trip fixtures. |
| OD-006 | Desktop bundler | CANDIDATE | electron-vite 6.0.0/Vite 8.4.1 builds Electron 45.6.1 main/preload and React 19.3.1 renderer; TypeScript checks and live Windows runtime/preload bridge pass. Still verify offline packaged assets and Windows installer compatibility. |
| OD-007 | Workspace boundaries tooling | CANDIDATE | Compare Nx constraints with a smaller equivalent; demonstrate CI rejection of forbidden imports and deep imports. |
| OD-008 | 2D/3D viewers | CANDIDATE | Prototype real footing drawings and scenes; measure selection, annotations, scale, picking, scene size, and model handoff. |
| OD-009 | PDF/Excel tooling | CANDIDATE | Verify fonts, page layouts, schedule values/formulas, and long-output behavior using reviewed fixtures. |
| OD-010 | Benchmark environment | OPEN | Declare minimum Windows PC profile and small/typical/stress project fixture sizes; then establish numeric thresholds. |
| OD-011 | Engineering fixture module | OPEN | Define a non-shipping, meaningfully distinct payload/capability fixture that proves registration, persistence envelope, task/provenance flow, deterministic output, and no footing-specific core branch. |

