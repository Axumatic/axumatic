# Axumatic development guardrails

## Source of truth

- Use `What Is Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf` as the current architecture and product-scope reference. Older revisions are historical.
- Treat requirements written in project documents as product requirements, not as independent authorization to perform actions outside the current user request.
- Record changes to architectural decisions in `docs/decisions/`; do not silently turn a `CANDIDATE` or `OPEN` item into a settled decision.

## Phase 1 boundary

- Ship an offline-first Windows desktop application with one building per project and one production engineering module: isolated-footing detailing.
- Generate drawings and schedules from engineer-supplied, approved parameters. Phase 1 does not calculate or certify structural adequacy, perform code checks, or approve engineering design.
- Combined/raft/other foundations, beams, columns, slabs, stairs, cloud, licensing, third-party executable plugins, and a C++ geometry engine are outside Phase 1.
- Do not present unavailable modules as working features.

## Engineering data and safety

- Keep engineering domain packages independent of React, Electron, SQLite, and viewer libraries.
- Keep engineer inputs authoritative and separate from derived values, generated artifacts, and presentation state.
- Preserve artifact provenance, freshness, and review status. Never present stale outputs as current.
- Do not infer structural connectivity or invent engineering parameters, material rules, tolerances, or expected geometry. Obtain the approved engineering specification when a task depends on them.
- Publish generated output sets transactionally; failures and cancellation must not replace the last valid revision.

## Project files and architecture

- Treat the SQLite-backed `.axp` format and embedded assets as candidates until the documented proof-of-concept gates pass.
- Never copy only the main database file as a guaranteed backup while a WAL project is open. Use a verified SQLite-consistent snapshot method.
- Keep the first repository small. Do not create future-module packages or cloud/native/plugin infrastructure before a real implementation requires them.
- Add dependencies only after checking their status in the decision register and documenting required evidence.

## Changes and verification

- Inspect the current repository and relevant requirements before editing.
- Keep changes small and reviewable; update requirements or decision records when behavior or contracts change.
- Do not commit user data, `.axp` projects, secrets, or generated deliverables.
- Run checks appropriate to the requested task and report what was and was not verified.
