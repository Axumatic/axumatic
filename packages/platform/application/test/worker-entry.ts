/**
 * Worker-thread entry for `@axumatic/platform-application` generation jobs.
 * In production the desktop main process points `GenerationWorkerRunner` at an
 * equivalent entry that registers the shipping modules (Step 4+).
 */

import { runModuleWorkerHost } from '../src/index.ts';
import { FIXTURE_MODULE } from './fixture-module.ts';

runModuleWorkerHost([FIXTURE_MODULE]);
