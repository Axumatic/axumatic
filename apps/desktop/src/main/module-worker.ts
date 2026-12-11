/**
 * Background generation worker entry for the Electron main process
 * (roadmap Step 5, TASK-001). Bundled as a separate electron-vite main entry
 * (`out/main/module-worker.js`) so `GenerationWorkerRunner` can spawn it via
 * `worker_threads` in dev and in packaged builds. Registers only shipping
 * modules (PR-008 — future modules are never presented as working tools).
 */

import { runModuleWorkerHost } from '@axumatic/platform-application';
import { ISOLATED_FOOTING_MODULE } from '@axumatic/module-isolated-footing';

runModuleWorkerHost([ISOLATED_FOOTING_MODULE]);
