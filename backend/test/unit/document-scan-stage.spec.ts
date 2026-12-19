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

  it('does not wait forever for a stalled source after the scanner fails', async () => {
    const stream = new Readable({
      read() {
        // Deliberately never pushes: the scan failure itself must cancel the
        // source rather than waiting for another byte that may never arrive.
      },
    });
    const scanPort = {
      probe: async () => 'up' as const,
      scan: async () => {
        throw new ClamdUnavailableError();
      },
    };
    const outcome = await Promise.race([
      scanAndVerify({
        stream,
        scanPort,
        expectedSha256Hex: '0'.repeat(64),
        expectedSizeBytes: 1,
      }).then(
        () => 'unexpected-clean',
        (error: unknown) =>
          error instanceof ClamdUnavailableError
            ? 'unavailable'
            : 'wrong-error',
      ),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 200)),
    ]);
    expect(outcome).toBe('unavailable');
  });
});
