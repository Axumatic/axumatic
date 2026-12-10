# Implementation Roadmap

## Completed Baseline

- Established monorepo workspace boundaries across `apps/desktop` and `packages/*/*`.
- Implemented hardened Electron 45.6.1 + React 19.3.1 + TypeScript 7.0.2 desktop shell with `axumatic://` protocol serving, strict CSP, frame-verified IPC, native menus, session synchronization, and full dark/light theming.
- Implemented hardened SQLite (`better-sqlite3` 13.2.0, `WAL` mode) `.axp` storage adapter (`@axumatic/data-database`) with read-only header verification, atomic `create`, `saveAs`, `backup`, `restore`, immediate write transactions, and automated `node:test` verification (`pnpm test`).

## Upcoming Engineering & Core Stages

### 1. Core Units, Geometry & MIT Foundation Adapters (Completed)
- Locked ADRs `ADR-0002` through `ADR-0005` and `THIRD_PARTY_NOTICES.md`.
- Implemented `@axumatic/engineering-units` (canonical `mm`, `kg`, `MPa`, `rad`, Ethiopian `Ø14`/`Ø24` rebar catalog, `UnitAndDraftingPreferences`, presets, staleness fingerprinting, and Project Creation + Settings UI/IPC integration).
- Implemented `@axumatic/engineering-geometry` (right-handed `Frame3D`, stacked mat Z-layers, uniform & rectangular central/outer band bar zoning, mandrel fit checks, dual BBS cut-length methods, canonical shape keys, and 3D rebar tube meshes).
- Installed, pinned, and verified MIT foundation adapters across `@axumatic/exchange-dxf` (`nasjidwg` `0.19.0`), `@axumatic/viewer-2d` (`dxf-render` `1.7.2` + `three` `0.187.0`), `@axumatic/viewer-3d` (`three` `0.187.0`), `@axumatic/exchange-excel` (`exceljs` `4.4.0`), and `@axumatic/exchange-pdf` (`pdfkit` `0.21.0` + `pdf-lib` `1.17.1`).

### 2. Platform Contracts, Engineering Domain & Project Repositories (Completed)
Implement runtime-neutral contracts in `@axumatic/platform-contracts`, `@axumatic/engineering-domain`, and `@axumatic/data-repositories` to persist building metadata, reference levels/grids, structural object envelopes, explicit relationships, versioned `RulePack` bindings, and artifact provenance.

### 3. Application Orchestration & Background Execution (Completed)
Implement `@axumatic/platform-application` use cases, module registry, background worker execution, cooperative cancellation, and atomic artifact publication.
- `StructuralModuleRegistry` (frozen manifests, no element-specific core branches), `ValidationEngine` (pinned rule packs, permitted `ValidationClass`es only, JSON-safe normalized inputs), and `TaskTracker` (strict `TASK-001`..`TASK-003` state machine with per-task `AbortSignal`s).
- `GenerationWorkerRunner` + `runModuleWorkerHost`: pure module computation on `worker_threads` with cooperative cancellation, hard-terminate grace fallback, wall-clock timeouts, and crash detection (`ADR-0006`).
- `ElementArtifactGenerationService`: snapshot → validate → fingerprint → worker generation → atomic stale-snapshot-guarded publication; failures/cancellations never publish and always preserve last-known-good revisions (`ART-005`).
- `OD-011` non-shipping fixture module proves registration, persistence envelope, task/provenance flow, and deterministic output through the neutral orchestration path.

### 4. Isolated-Footing Detailing Module
Implement `@axumatic/module-isolated-footing` against approved engineering specifications and regression fixtures (`OD-004`).

### 5. Visualization, Deliverables & Frontend Redesign
Implement 2D/3D viewers (`@axumatic/viewer-2d`, `@axumatic/viewer-3d`), PDF/Excel/DXF exporters (`@axumatic/exchange-*`), and the full engineering UI redesign on top of the completed core services.
