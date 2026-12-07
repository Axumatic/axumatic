# Open decisions and proof-of-concept gates

Do not freeze the affected schema, interface, or release promise until the listed evidence is recorded. Decision owners should include the product owner and, for engineering semantics, an engineering reviewer.

| ID | Topic | Status | Required evidence / decision |
|---|---|---|---|
| OD-001 | Canonical units and coordinate convention | OPEN | Approve canonical unit per dimension; origin, axes, handedness, transforms, precision, and operation-specific tolerances. |
| OD-002 | SQLite Node driver and WAL snapshots | OPEN | Verify supported Windows behavior for transactions, WAL, consistent backup/Save As, restore, migrations, and crash recovery. |
| OD-003 | `.axp` format and attachment storage | CANDIDATE | Measure BLOB limits/retrieval and representative project sizes; decide whether imported attachments are needed in Phase 1. |
| OD-004 | Isolated-footing supported cases | OPEN | Engineering reviewer approves input schema, geometry configurations, views, annotation conventions, schedules/BBS fields, expected results, and warning behavior. |
| OD-005 | DXF implementation and target CAD | OPEN | Select target applications/versions and pass entity, layer, unit, text/font, dimension, lineweight, extents, and round-trip fixtures. |
| OD-006 | Desktop bundler | CANDIDATE | Build/package offline Electron main, preload, and renderer; verify secure defaults and Windows installer compatibility. |
| OD-007 | Workspace boundaries tooling | CANDIDATE | Compare Nx constraints with a smaller equivalent; demonstrate CI rejection of forbidden imports and deep imports. |
| OD-008 | 2D/3D viewers | CANDIDATE | Prototype real footing drawings and scenes; measure selection, annotations, scale, picking, scene size, and model handoff. |
| OD-009 | PDF/Excel tooling | CANDIDATE | Verify fonts, page layouts, schedule values/formulas, and long-output behavior using reviewed fixtures. |
| OD-010 | Benchmark environment | OPEN | Declare minimum Windows PC profile and small/typical/stress project fixture sizes; then establish numeric thresholds. |
| OD-011 | Engineering fixture module | OPEN | Define a non-shipping, meaningfully distinct payload/capability fixture that proves registration, persistence envelope, task/provenance flow, deterministic output, and no footing-specific core branch. |

