# Phase 1 startup sequence

## Completed in this setup

- Initialized the repository and pnpm workspace structure.
- Added a Phase 1 requirements baseline, architecture decision record, open-decision register, and project guardrails.
- Created package boundaries for the initial desktop, platform, engineering, isolated-footing, data, visualization, exchange, and UI areas.
- Did not install candidate libraries or freeze `.axp`, canonical units, DXF, or engineering input choices.

## Next implementation stages

### 1. Desktop/toolchain proof

Choose and prove an Electron bundler and minimal React/TypeScript shell. Validate offline packaged assets, preload isolation, sandbox, IPC validation, CSP, app lifecycle, and a Windows development build. Record exact versions only after the spike.

### 2. `.axp` proof of concept

Compare supported SQLite Node drivers. Demonstrate create/open/save/Save As, embedded asset test, WAL behavior, consistent backup/restore, migration, move, crash recovery, and representative file-size performance on Windows. Do not freeze the project schema until OD-001 through OD-004 are resolved.

### 3. Engineering inputs and fixture approval

Obtain reviewer-approved isolated-footing cases, input schema, unit/coordinate rules, drawing conventions, schedule fields, expected outputs, and tolerances. Do not invent these values in code.

### 4. Element-neutral extension proof

Implement a small internal-only fixture module with a distinct payload and capability shape. Prove module registration, persistence envelope, task flow, provenance, deterministic output, and atomic publication without footing-specific platform branching.

### 5. Production isolated-footing module

Implement only after the approved engineering inputs and fixture evidence are available. Add supported geometry, drawings, schedules, and exports behind the established contracts.

## Deferred

Additional foundations, beams, columns, slabs, stairs, C++ engine, cloud/SaaS, licensing, collaboration, synchronization, and third-party executable plugins each require later scoped specifications.
