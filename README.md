# Axumatic

Axumatic is an offline-first Windows desktop application for structural detailing. The Phase 1 product proves one complete isolated-footing detailing workflow in a reusable, one-building project model.

## Current baseline

- Architecture and scope: [Revision 1.2](What%20Is%20Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf)
- Phase 1 requirements: [docs/requirements/phase-1.md](docs/requirements/phase-1.md)
- Architecture decisions: [docs/decisions/ADR-0001-architecture-baseline.md](docs/decisions/ADR-0001-architecture-baseline.md)
- Open decisions: [docs/decisions/open-decisions.md](docs/decisions/open-decisions.md)
- Development sequence: [docs/roadmap/phase-1-startup.md](docs/roadmap/phase-1-startup.md)

`Branding/` contains the supplied product identity assets. The original architecture PDFs in `What Is Axumatic/` are retained as project references; Revision 1.2 is the active baseline.

## Workspace

This is a pnpm workspace with Phase 1 package boundaries. pnpm 11.25.0 is pinned for repeatable local workspace operations. The first Electron/React shell and SQLite `.axp` storage proof are implemented as prototypes; their production choices remain provisional.

```powershell
pnpm install
```

To start the desktop renderer and Electron shell:

```powershell
pnpm install
pnpm dev
```

The app and storage proof have been verified on Electron 45.6.1 using better-sqlite3's prebuilt N-API binary. No Visual Studio C++ build tools are required for this tested target. They are only needed if a future target has no compatible prebuilt binary and the addon must be compiled from source. `pnpm install` downloads the Electron runtime, so a restricted network can block startup.

To run the SQLite project-file proof independently:

```powershell
pnpm poc:project
```

The current `.axp` prototype uses better-sqlite3. See the proof gates and remaining decisions in `docs/roadmap/phase-1-startup.md` and `docs/decisions/open-decisions.md`.

## Scope reminder

Phase 1 is detailing automation from engineer-approved inputs. It does not perform structural analysis, design, code-compliance verification, or safety certification. Any UI or exported deliverable must preserve that boundary.
