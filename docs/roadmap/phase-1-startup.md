# Implementation Roadmap

## Completed Baseline

- Established monorepo workspace boundaries across `apps/desktop` and `packages/*/*`.
- Implemented hardened Electron 45.6.1 + React 19.3.1 + TypeScript 7.0.2 desktop shell with `axumatic://` protocol serving, strict CSP, frame-verified IPC, native menus, session synchronization, and full dark/light theming.
- Implemented hardened SQLite (`better-sqlite3` 13.2.0, `WAL` mode) `.axp` storage adapter (`@axumatic/data-database`) with read-only header verification, atomic `create`, `saveAs`, `backup`, `restore`, immediate write transactions, and automated `node:test` verification (`pnpm test`).

## Upcoming Engineering & Core Stages

### 1. Core Platform & Domain Contracts
Implement runtime-neutral contracts in `@axumatic/platform-contracts`, `@axumatic/engineering-domain`, `@axumatic/engineering-units`, and `@axumatic/engineering-geometry` once canonical units and coordinate conventions (`OD-001`) are approved.

### 2. Project Domain Schema & Repositories
Extend `.axp` migrations and `@axumatic/data-repositories` to persist building metadata, reference levels/grids, structural object envelopes, explicit relationships, and artifact provenance.

### 3. Application Orchestration & Background Execution
Implement `@axumatic/platform-application` use cases, module registry, background worker execution, cooperative cancellation, and atomic artifact publication.

### 4. Isolated-Footing Detailing Module
Implement `@axumatic/module-isolated-footing` against approved engineering specifications and regression fixtures (`OD-004`).

### 5. Visualization, Deliverables & Frontend Redesign
Implement 2D/3D viewers (`@axumatic/viewer-2d`, `@axumatic/viewer-3d`), PDF/Excel/DXF exporters (`@axumatic/exchange-*`), and the full engineering UI redesign on top of the completed core services.
