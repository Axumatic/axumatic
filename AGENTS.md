# Axumatic Engineering & Development Guardrails

## Source of Truth

- Use `What Is Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf` as the active architecture reference.
- Treat requirements in `docs/` as product specifications, not independent authorization to perform unrequested changes.
- Record architectural changes in `docs/decisions/`; never silently convert an `OPEN` engineering decision into invented assumptions.

## Product Scope & Responsibility Boundary

- Axumatic is a local Windows desktop structural detailing application backed by single-file `.axp` SQLite project databases.
- Generate drawings and reinforcement schedules strictly from engineer-supplied, approved parameters. Axumatic does not perform structural analysis, code-compliance checks, or structural certification.
- Expose only verified, production-ready capabilities in the user interface. Never present unimplemented modules as active tools.

## Engineering Data & Safety

- Keep engineering domain packages independent of React, Electron, SQLite, and viewer libraries.
- Keep engineer inputs authoritative and separate from derived values, generated artifacts, and UI presentation state.
- Preserve artifact provenance, freshness, and review status. Never present stale outputs as current.
- Do not infer structural connectivity or invent engineering parameters, material rules, tolerances, or expected geometry.
- Publish generated output sets transactionally; failures or cancellations must preserve the last valid revision.

## Project Storage & Reliability

- Use SQLite WAL mode with online verified snapshots (`db.backup()`) and atomic file replacement for Create, Save Copy As, Backup, and Restore operations.
- Never copy only the main `.axp` file while a WAL database is open, and never mutate non-Axumatic files before read-only header verification.
- Keep package boundaries clean and add dependencies only when justified by an implementation requirement.

## Verification Discipline

- Inspect existing source code and contracts before editing.
- Keep changes focused, production-hardened, and covered by automated verification (`pnpm typecheck`, `pnpm test`, `pnpm build`).
- Never commit user `.axp` project files, secrets, or generated deliverables.
