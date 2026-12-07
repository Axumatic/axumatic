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

This is a pnpm workspace with Phase 1 package boundaries. pnpm 11.25.0 is pinned for repeatable local workspace operations. Nx, the UI/build libraries, SQLite driver, and export libraries remain candidates or open choices and are intentionally not installed by this scaffold.

```powershell
pnpm install
```

The workspace is currently a structure and requirements baseline, not yet a runnable desktop app. The first implementation work is the project-file proof of concept and desktop shell described in `docs/roadmap/phase-1-startup.md`.

## Scope reminder

Phase 1 is detailing automation from engineer-approved inputs. It does not perform structural analysis, design, code-compliance verification, or safety certification. Any UI or exported deliverable must preserve that boundary.
