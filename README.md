# Axumatic

Axumatic is a Windows desktop application for structural engineering detailing and reinforcement schedule preparation.

## Architecture & Documentation

- Architecture specification: [Axumatic Technical Architecture Specification (Rev 1.2)](What%20Is%20Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf)
- Product requirements: [docs/requirements/phase-1.md](docs/requirements/phase-1.md)
- Architecture decisions: [docs/decisions/ADR-0001-architecture-baseline.md](docs/decisions/ADR-0001-architecture-baseline.md)
- Engineering & tooling decision register: [docs/decisions/open-decisions.md](docs/decisions/open-decisions.md)
- Implementation roadmap: [docs/roadmap/phase-1-startup.md](docs/roadmap/phase-1-startup.md)

`Branding/` contains official product identity assets.

## Workspace Commands

Install workspace dependencies with `pnpm`:

```powershell
pnpm install
```

Run TypeScript verification, storage tests, and production builds:

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Launch the desktop application in development mode:

```powershell
pnpm dev
```

Package the Windows NSIS installer:

```powershell
pnpm --filter @axumatic/desktop package:win
```

## Engineering Responsibility Boundary

Axumatic generates structural detailing drawings and schedules strictly from engineer-supplied, approved parameters. It does not perform structural analysis, structural sizing, code-compliance verification, or safety certification. All deliverables require review and approval by a licensed structural engineer.
