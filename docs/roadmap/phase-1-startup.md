# Phase 1 startup sequence

## Completed in this setup

- Initialized the repository and pnpm workspace structure.
- Added a Phase 1 requirements baseline, architecture decision record, open-decision register, and project guardrails.
- Created package boundaries for the initial desktop, platform, engineering, isolated-footing, data, visualization, exchange, and UI areas.
- Added a minimal Electron 45.6.1 + electron-vite 6.0.0 + Vite 8.4.1 + React 19.3.1 + TypeScript 7.0.2 shell. Main, preload, and renderer production bundles build; the live Windows development window displays runtime details and confirms the restricted preload bridge is ready. The renderer fallback helped identify and correct the preload output path (`index.cjs`).
- Added a SQLite `.axp` storage proof using better-sqlite3 13.2.0. All seven WAL snapshot, embedded BLOB round trip, Save As, migration, restore, closed-file move/reopen, forced process-exit rollback, and integrity checks pass under both Node 26.13.1 and Electron 45.6.1, using SQLite 3.54.1.
- `pnpm --filter @axumatic/desktop typecheck` and `pnpm build` pass. The Electron storage proof confirms the prebuilt N-API addon works on this Windows target; a local C++ toolchain is not required for the current pinned setup.
- These are prototype results only. Do not freeze `.axp`, canonical units, DXF, or engineering input choices.

## Next implementation stages

### 1. Desktop/toolchain proof

Complete the packaged-app check: verify offline custom-protocol assets and Windows installer compatibility. Keep driver adoption provisional until representative project-size and clean-install evidence is recorded.

### 2. `.axp` proof of concept

The first driver proof passes under Node and the live Electron runtime. Next, measure representative project sizes on the minimum Windows profile. Do not freeze the project schema until OD-001 through OD-004 are resolved.

### 3. Engineering inputs and fixture approval

Obtain reviewer-approved isolated-footing cases, input schema, unit/coordinate rules, drawing conventions, schedule fields, expected outputs, and tolerances. Do not invent these values in code.

### 4. Element-neutral extension proof

Implement a small internal-only fixture module with a distinct payload and capability shape. Prove module registration, persistence envelope, task flow, provenance, deterministic output, and atomic publication without footing-specific platform branching.

### 5. Production isolated-footing module

Implement only after the approved engineering inputs and fixture evidence are available. Add supported geometry, drawings, schedules, and exports behind the established contracts.

## Deferred

Additional foundations, beams, columns, slabs, stairs, C++ engine, cloud/SaaS, licensing, collaboration, synchronization, and third-party executable plugins each require later scoped specifications.
