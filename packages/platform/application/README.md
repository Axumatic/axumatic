# Application services (`@axumatic/platform-application`)

Node-side application orchestration between the desktop shell and the engineering core. Never import this package from the renderer.

- **`StructuralModuleRegistry`** — strict, deterministic registration of `StructuralDetailingModule` implementations with frozen manifests; core services resolve modules only through the registry, never through element-type branches (`ENG-006`, `ENG-007`, `OD-011`).
- **`ValidationEngine`** — pre-flight input validation under a pinned, engine-resolved `RulePack`; enforces the three permitted `ValidationClass`es and JSON-safe normalized inputs for worker transport.
- **`TaskTracker`** — `BackgroundTaskRecord` lifecycle (`TASK-001`..`TASK-003`) with legal state transitions and per-task `AbortSignal`s for cooperative cancellation.
- **`GenerationWorkerRunner` + `runModuleWorkerHost`** — background execution of pure module computation on `worker_threads` workers: cooperative cancel via message flag and `throwIfJobCancelled()` checkpoints, hard-terminate grace fallback, wall-clock timeouts, and crash detection. Workers never touch SQLite.
- **`ElementArtifactGenerationService`** — the generate-element-artifacts use case: snapshot → validate → fingerprint → worker generation → atomic, stale-snapshot-guarded publication through `@axumatic/data-repositories`. Failure, cancellation, and stale snapshots never publish; last-known-good revisions are always preserved (`ART-005`).

Verification: `pnpm typecheck`, `pnpm test` (includes the OD-011 non-shipping fixture-module flow).
