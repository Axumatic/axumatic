# Axumatic Phase 1 requirements baseline

**Status:** Proposed baseline derived from Architecture Specification Rev 1.2.  
**Scope:** Offline Windows desktop; one building per project; isolated-footing detailing from engineer-approved inputs.  
**Requirement source:** `What Is Axumatic/Axumatic_Technical_Architecture_Specification_Rev_1.2.pdf`, especially Sections 1, 7–15, and 19–23.

This file makes the first release boundary reviewable. It does not supply engineering design criteria or replace approval by a qualified engineering reviewer.

## Product and workflow requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| PR-001 | The installed Windows application works offline without a mandatory account, network connection, or cloud service. | Clean install launches and completes the Phase 1 workflow with network disconnected. |
| PR-002 | One Phase 1 project contains one building and its shared project context. | Create, save, close, reopen, validate, back up, and restore a project with project metadata, units, origin, levels/grids, stable IDs, objects, and artifacts. |
| PR-003 | The app provides one complete isolated-footing detailing module using only engineering-approved supported configurations. | Approved module fixtures pass; unsupported inputs are rejected with field-specific feedback. The supported cases and input schema remain OPEN. |
| PR-004 | The engineer can inspect a footing plan, specified sections, dimensions/annotations, and a 3D visual representation. | Reviewed view fixtures match approved geometry and annotation expectations. Exact view and annotation conventions remain OPEN. |
| PR-005 | The app produces a footing drawing sheet and reinforcement/BBS schedule derived from supplied parameters. | Schedule and drawing outputs match reviewed fixtures and carry provenance. Field definitions and conventions remain OPEN. |
| PR-006 | PDF and Excel deliverables are generated; DXF is delivered only after the selected implementation passes target-CAD compatibility checks. | PDF/Excel content and layout checks pass. DXF entity/layer/unit/text/dimension and target-application fixtures pass before claiming support. |
| PR-007 | Screens, reports, and exports state that Phase 1 does not establish structural adequacy or code compliance. | Limitation notice is visible in relevant UI and included in generated deliverable metadata/content. |
| PR-008 | The UI exposes only available capabilities; future structural modules are not presented as working tools. | Phase 1 explorer contains project/building/reference context, isolated footings, and documents only. |

## Engineering data and module requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| ENG-001 | Engineering packages run without Electron or React dependencies. | Automated dependency-boundary check rejects forbidden imports. |
| ENG-002 | Engineer inputs are authoritative and separate from derived values, artifacts, and presentation state. | Save/open and generation fixtures demonstrate each data class and no generated value overwrites user input. |
| ENG-003 | Persisted project, building, level, grid, object, relationship, artifact slot, and document identities are stable UUIDs; human marks are labels only. | Rename and relationship fixtures preserve object references; deleted IDs are not reused. |
| ENG-004 | Coordinate frames, units, precision, and operation-specific tolerances are explicit. | Engineering-reviewed registry and coordinate convention are approved before schema freeze; fixtures cover conversions and tolerance boundaries. **OPEN.** |
| ENG-005 | Structural relationships are explicit and engineer-confirmed; geometry contact does not infer support or connectivity. | Relationship validation fixtures reject or flag unresolved/deleted references. |
| ENG-006 | Modules accept validated immutable inputs and return typed results; they do not write directly to project storage. | Contract tests verify validation, generation, error output, and no direct database access. |
| ENG-007 | Future structural types use independent public module contracts and element-neutral platform services. | Stage 4 fixture module registers, persists a distinct sample payload, runs through task/provenance/publication flow, and requires no footing-specific core branch. |

## Artifact, task, and regeneration requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| ART-001 | Each logical artifact has a stable `artifactId`; each immutable generated revision has a distinct `revisionId`. | Regeneration preserves slot ID and creates a new revision ID; historical revisions remain addressable. |
| ART-002 | Each generated revision records source object revision, normalized input/dependency fingerprint, module/engine/profile/schema versions, task ID, time, and output fingerprint. | Provenance is persisted and checked on save/open and generation fixtures. |
| ART-003 | Freshness and human review are separate states; stale output is never shown as current. | UI/state tests cover current, stale, failed/cancelled, and review transitions. Review is not structural approval. |
| ART-004 | Dependency invalidation affects declared dependents only; shared changes invalidate all and only their dependents. | Fixtures verify affected outputs become stale and unrelated output fingerprints remain unchanged. |
| ART-005 | Generate from a frozen input snapshot and publish the complete logical result set atomically only if the source snapshot remains current. | Failure, cancellation, invalid result, or changed input leaves the previous valid output intact and no partial set current. |
| TASK-001 | Long-running work does not block the renderer or Electron main process. Workers consume validated snapshots; main services own database transactions and filesystem authority. | Responsiveness, worker failure, and main-process storage integration evidence. |
| TASK-002 | Tasks have stable identity and explicit queued/running/cancelling/completed/failed/cancelled/interrupted states, progress, errors, and result references. | Task protocol and UI lifecycle fixtures, including restart recovery. |
| TASK-003 | Cancellation is cooperative and cancelled/failed/interrupted work cannot publish partial outputs. Retries are idempotent or explicitly guarded. | Cancellation, crash, and retry fixtures. |

## Project-file and reliability requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| FILE-001 | The preferred `.axp` design is one SQLite-backed file, with project attachments embedded and rebuildable caches outside it. This remains a **CANDIDATE** until the format spike passes. | Driver, BLOB size/performance, project move, and recovery evidence on supported Windows versions. |
| FILE-002 | WAL databases are backed up and copied through a SQLite-consistent snapshot mechanism, never by copying only the active main file. | Driver-supported Online Backup API, `VACUUM INTO`, or equivalent verified under selected WAL configuration. **OPEN.** |
| FILE-003 | Create, open, save, Save As, backup, restore, migration, close, and recovery preserve the last valid project. Unknown future formats are not modified. | Versioned file lifecycle and forced-termination fixtures pass. |
| FILE-004 | Each logical edit is transactional; visible save status changes to Saved only after commit succeeds. | Transaction, disk-full, permission, close, and recovery fixtures. |
| FILE-005 | Exports are frozen deliverables with source revision/provenance; they are marked outdated when inputs change and are not silently overwritten. | Export lifecycle fixtures. |

## Security, performance, and release requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| SEC-001 | Renderer isolation, disabled Node integration, sandboxing, restricted preload, validated IPC sender/payloads, restrictive CSP, navigation/window restrictions, and safe external links are enforced. | Automated Electron configuration and IPC/security fixtures. |
| SEC-002 | Imported project/attachment data is treated as untrusted and checked for signature, structure, size, and path safety. | Malformed, oversized, corrupt, and traversal fixtures. Attachment size limit remains OPEN. |
| PERF-001 | Performance is measured on a declared Windows baseline with small, typical, stress, export, and recovery fixtures. No numeric service-level promise is made before measurement. | Repeatable benchmark record includes hardware, OS, app build, and dataset hash; numeric thresholds are agreed after baseline measurement. |
| QA-001 | Engineering regression evidence is reviewed and versioned separately from software test evidence. | Fixture includes input, expected output, tolerances, warnings/errors, versions, and named reviewer/scope. |
| QA-002 | Release evidence covers architecture, data integrity, engineering regression, regeneration, exports, security, performance, installer, and recovery gates. | Machine-readable/reviewable gate record for each release candidate. |

## Explicit exclusions from Phase 1

- Structural analysis, load combinations, soil bearing calculations, footing sizing, reinforcement design/optimization, code compliance, safety certification, or automatic engineering sign-off.
- Other foundations, beams, columns, slabs, stairs, general-purpose CAD editing, and DWG authoring.
- Cloud accounts, SaaS, licensing, subscriptions, collaboration/synchronization, third-party executable plugins, and C++ geometry kernel.

## Open inputs that block schema or release freeze

1. Canonical unit per physical dimension; project axes, origin, handedness, transforms, and engineering tolerances.
2. SQLite Node driver and its verified snapshot/backup behavior under the chosen Windows/WAL configuration.
3. Maximum embedded asset size and whether imported attachments are required in Phase 1.
4. Approved isolated-footing configurations, input schema, views, annotations, schedule/BBS fields, and expected fixtures.
5. Target CAD products/versions and DXF entities, layers, fonts, dimensions, units, and lineweight requirements.
6. Minimum Windows hardware profile and representative fixture sizes.

