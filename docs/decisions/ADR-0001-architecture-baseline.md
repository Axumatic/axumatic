# ADR-0001: Phase 1 architecture baseline

- **Status:** Accepted direction; implementation details remain gated as noted below.
- **Date:** 2026-12-07
- **Source:** Axumatic Technical Architecture Specification Rev 1.2.

## Context

Axumatic is an offline-first Windows structural detailing product. Phase 1 must prove one complete isolated-footing workflow without binding engineering truth to the renderer, storage engine, or visualization library. The wider product should be able to add structural modules incrementally, while the first release remains deliberately narrow.

## Accepted direction

- One installed Windows desktop application, offline-first, with no mandatory cloud/account dependency.
- Modular monolith with application ports/adapters and enforced package boundaries.
- React + TypeScript renderer direction and Electron desktop direction.
- One building per initial project; only isolated footing is a production module in Phase 1.
- Engineer-supplied approved inputs are authoritative; generated geometry/documents are traceable artifacts.
- Explicit relationships only; no inferred structural connectivity.
- Background tasks use immutable snapshots and atomic result publication.
- Phase 1 makes no structural design, code-compliance, or safety certification claim.

## Provisional tooling

pnpm 11.25.0 is pinned for this initial workspace because it is available in the setup environment. This is an operational bootstrap choice, not approval of the full pnpm+Nx candidate stack. Nx and an equivalent boundary-check implementation remain to be evaluated before CI enforcement is finalized.

The project file, SQLite driver, UI/build libraries, viewers, DXF/PDF/Excel libraries, and installer remain candidates/open as shown in `open-decisions.md`. No dependency versions are locked here.

## Consequences

- The initial repo contains Phase 1 package boundaries and requirements documentation, but no application feature code or speculative future modules.
- `.axp` schema freeze waits for the proof-of-concept gates and engineering inputs in the requirements baseline.
- New module work must preserve existing platform contracts or introduce reviewed additive changes; no promise of zero schema evolution is made.

