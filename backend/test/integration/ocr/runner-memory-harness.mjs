// Executes inside the exact production base image (node:24.22.1-bookworm-slim,
// digest-pinned) for the reviewer-addition-A3 memory proof: the real
// ocr-runner.ts wraps the child in prlimit, a memory-hog child exceeds the
// bound, and the run must be killed and classified environmental — never
// corrupt input. Node 24 type stripping loads the TypeScript module directly;
// ocr-runner.ts is deliberately written in erasable-only syntax with
// node-core imports so this works. The hog is perl (present in the slim base
// image) because perl — like the production python/tesseract child tree —
// carries a small virtual-memory footprint, so RLIMIT_AS bounds it honestly.
// Node itself could never prove this: V8 reserves gigabytes of virtual
// address space at startup and dies under any small RLIMIT_AS before running
// a single instruction.
import { writeFile } from 'node:fs/promises';
import { OcrRunner } from '/work/backend/src/modules/documents/pipeline/ocr-runner.ts';

const hog = '/tmp/ocrwork/hog.pl';
await writeFile(hog, 'my $x = "a" x (1024*1024);\nwhile (1) { $x .= $x; }\n');

const runner = new OcrRunner({
  pythonPath: 'perl',
  driverPath: hog,
  workdirRoot: '/tmp/ocrwork',
  timeoutMs: 60000,
  memoryLimitBytes: 128 * 1024 * 1024,
  env: { PATH: process.env.PATH ?? '' },
});
const started = Date.now();
const result = await runner.run({
  plaintext: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
  pages: [1],
  sink: { storeArtifact: () => Promise.resolve() },
});
const elapsedMs = Date.now() - started;
// Enforcement means the child died long before the 60 s wall-clock timeout:
// 'no_envelope' after a fast death is the memory-kill signature. 'timeout'
// here would mean the hog ran unbounded — proof failure.
console.log(
  JSON.stringify({
    outcome: result.outcome,
    classification:
      result.outcome === 'failed' ? result.classification : undefined,
    detail: result.outcome === 'failed' ? result.detail : undefined,
    elapsedMs,
    childDiedBeforeTimeout:
      result.outcome === 'failed' && result.detail !== 'timeout',
  }),
);
