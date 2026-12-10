/**
 * Worker-thread entry for `@axumatic/module-isolated-footing` generation jobs.
 * Mirrors the platform-application worker-entry pattern: the desktop main process
 * will point `GenerationWorkerRunner` at an equivalent entry registering shipping
 * modules (app-side IPC wiring is roadmap Step 5).
 */

import { runModuleWorkerHost } from '@axumatic/platform-application';
import { ISOLATED_FOOTING_MODULE } from '../src/index.ts';

runModuleWorkerHost([ISOLATED_FOOTING_MODULE]);
