import { runStorageProof } from '../src/index.js';

try {
  const result = await runStorageProof();
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
}
