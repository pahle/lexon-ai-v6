import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { ClamdUnavailableError } from '../../src/modules/documents/pipeline/clamd-client.js';
import { scanAndVerify } from '../../src/modules/documents/pipeline/scan-stage.js';

// C1 task 7: an oversized upload must not leave a scan-unavailable pass
// wedged behind the one-megabyte scan tee. The scan error is fail-closed and
// the byte pump must unwind instead of retaining the source stream forever.
describe('scanAndVerify oversized scan-unavailable cleanup', () => {
  it('unwinds the byte pump when the scanner fails before consuming a large stream', async () => {
    let sourceFinished = false;
    let yielded = 0;
    const chunk = Buffer.alloc(64 * 1024, 7);
    const stream = Readable.from(
      (function* () {
        try {
          while (true) {
            yielded += 1;
            yield chunk;
          }
        } finally {
          sourceFinished = true;
        }
      })(),
    );
    const scanPort = {
      probe: async () => 'up' as const,
      scan: async () => {
        throw new ClamdUnavailableError();
      },
    };

    await expect(
      scanAndVerify({
        stream,
        scanPort,
        expectedSha256Hex: createHash('sha256').update(chunk).digest('hex'),
        expectedSizeBytes: chunk.length,
      }),
    ).rejects.toThrow(ClamdUnavailableError);

    await vi.waitFor(
      () => {
        expect(sourceFinished).toBe(true);
      },
      { timeout: 500, interval: 10 },
    );
    expect(yielded).toBeGreaterThan(0);
  });
});
