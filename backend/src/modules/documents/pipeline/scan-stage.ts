import { createHash, type Hash } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import { ClamdUnavailableError, type ClamdScanPort } from './clamd-client.js';

export type ScanOutcome = 'clean' | 'infected' | 'checksum_mismatch';

/** Scan stage: one single pass over the quarantine bytes. Every chunk feeds
 * clamd INSTREAM and the incremental SHA-256 simultaneously — the digest is
 * computed here in the worker, never in the API, and the object is never
 * buffered whole: memory stays bounded by the chunk high-water mark
 * regardless of file size. */
export async function scanAndVerify(input: {
  stream: Readable;
  scanPort: ClamdScanPort;
  expectedSha256Hex: string;
  expectedSizeBytes: number;
}): Promise<ScanOutcome> {
  const hash: Hash = createHash('sha256');
  const tee = new PassThrough({ highWaterMark: 1024 * 1024 });
  const scanPromise = input.scanPort.scan(tee);
  let bytes = 0;
  const pump = (async () => {
    try {
      for await (const chunk of input.stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buffer);
        bytes += buffer.length;
        if (!tee.write(buffer))
          await new Promise<void>((resolve) => tee.once('drain', resolve));
      }
      tee.end();
    } catch (error) {
      tee.destroy(error instanceof Error ? error : new Error('stream failed'));
    }
  })();
  // The scan drives the outcome; a pump failure surfaces through the tee
  // destroying the scan stream, which the client classifies as unavailable.
  const scanned = await scanPromise.catch((error: unknown) => {
    if (error instanceof ClamdUnavailableError) throw error;
    throw new ClamdUnavailableError();
  });
  await pump;
  if (
    bytes !== input.expectedSizeBytes ||
    hash.digest('hex') !== input.expectedSha256Hex
  )
    return 'checksum_mismatch';
  return scanned;
}
