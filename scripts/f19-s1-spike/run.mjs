import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

execFileSync(
  process.execPath,
  [
    fileURLToPath(
      new URL('../../backend/test/spikes/f19-s1/run.mjs', import.meta.url),
    ),
  ],
  { stdio: 'inherit' },
);
