# ADR-0006: Background Worker Execution & Atomic Artifact Publication

- **Status:** Accepted
- **Date:** 2026-12-10
- **Relates to:** `OD-011` (engineering fixture module), `TASK-001`..`TASK-003`, `ART-005`, `ENG-006`, `ENG-007`
- **Sources:**
  - `What Is Axumatic/Axumatic_V1_Product_and_Engineering_Specification.pdf` (Sections 17–18, background task & validation-class requirements)
  - `docs/decisions/ADR-0004-clean-room-detailing-geometry.md`, `docs/decisions/ADR-0005-bbs-cut-length-methods.md`
  - `docs/decisions/open-decisions.md` (`OD-011`)

## Context

Generation of drawings, schedules, and export payloads for a structural element is pure computation over engineer-supplied inputs, but it can be long-running (mesh tessellation, bar zoning, export rendering). The Electron main process must stay responsive, and `better-sqlite3` is a synchronous, single-connection driver that must remain confined to one thread. Cancellation must be prompt but never destructive: a cancelled or failed generation must never remove or partially replace the last valid artifact revisions (`ART-005`).

## Decision

`@axumatic/platform-application` implements the following architecture:

### 1. One `worker_threads` worker per generation job

- The `GenerationWorkerRunner` accepts an **injected worker entry URL**; the desktop host supplies the entry script (production entry registers shipping modules; tests register the `OD-011` fixture). The package never imports Electron.
- Workers execute **only pure module computation**: `validateInput` (defense-in-depth re-validation of the transported input) and `generateArtifacts`. Workers never open SQLite, never touch the `.axp` file, and never publish.

### 2. All persistence stays on the main thread

- `ElementArtifactGenerationService` performs pre-flight (registry lookup, pinned rule-pack resolution, validation, canonical fingerprint), then hands the JSON-safe normalized input to the worker, and finally publishes through `ProjectDomainRepository.publishElementArtifactSet` inside a single transaction guarded by the snapshot's `authoritativeRevision` + `canonicalInputFingerprint`. A stale snapshot throws and the previous revisions are preserved untouched.

### 3. Two-layer cooperative cancellation with a hard fallback

- Each `BackgroundTaskRecord` owns an `AbortController` (`TaskTracker`). Aborting posts a `cancel` message; the worker host sets a flag; module code checkpoints via `throwIfJobCancelled()` at its own yield points and reports progress via `reportJobProgress()`.
- If the worker does not acknowledge within `cancelGraceMs` (default 2000 ms — e.g. a CPU-bound loop ignoring checkpoints), the runner hard-terminates it. Both paths reject with `JobCancelledError`; the service additionally re-checks the signal in the publish window immediately before publication. Any non-cancellable remainder is bounded by the job's wall-clock timeout (`JobTimeoutError`).

### 4. Single neutral module resolution path

- Modules are resolved exclusively through `StructuralModuleRegistry` with frozen manifests; core services contain no element-type branches (`ENG-007`). The non-shipping `OD-011` fixture module registers, generates, publishes, cancels, and fails through exactly the same path as any future shipping module — proving the orchestration is footing-agnostic.

### 5. Fingerprint handshake refuses drifted computation

- The main thread computes `computeCanonicalInputFingerprint(normalizedInput, rulePack)` before dispatch; the worker must echo an identical value after generation. Any mismatch (non-idempotent normalization, transport corruption) fails the task without publishing. `validateInput` must therefore be **idempotent on its own normalized output** and produce **JSON-serializable** results.

### 6. Strict task lifecycle

- `TaskTracker` enforces `queued → running → completed | failed | cancelled | interrupted` (plus `cancelling` for cooperative cancel) from an explicit transition table; terminal states are immutable frozen records. Worker crashes map to `interrupted`, module/validation failures to `failed`, cancellation to `cancelled`.

## Consequences

- The main thread stays responsive; generation cost scales without blocking UI or IPC.
- Cancellation is prompt at module-defined checkpoints and bounded (grace + timeout) even for uncooperative modules; no path publishes partial results.
- Per-job worker startup (module graph load) is accepted for Phase 1; pooling can be introduced later without contract changes (runner is behind the `GenerationJobRunner` interface).
- Module authors must keep `validateInput` idempotent and JSON-safe, and place `throwIfJobCancelled()` checkpoints in long loops.
- The fixture evidence for `OD-011` (registration, persistence envelope, task/provenance flow, deterministic output, no footing-specific core branch) is recorded by the `@axumatic/platform-application` test suite.
