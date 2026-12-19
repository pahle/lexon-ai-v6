import { createHash, type Hash } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import { ClamdUnavailableError, type ClamdScanPort } from './clamd-client.js';

function scanClosedError(tee: PassThrough): Error {
  return tee.errored ?? new Error('scan stream closed');
}

function waitForScanDrain(tee: PassThrough): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      tee.off('drain', drained);
      tee.off('error', failed);
      tee.off('close', closed);
    };
    const drained = () => {
      cleanup();
      resolve();
    };
    const failed = (error: Error) => {
      cleanup();
      reject(error);
    };
    const closed = () => {
      cleanup();
      reject(scanClosedError(tee));
    };
    tee.once('drain', drained);
    tee.once('error', failed);
    tee.once('close', closed);
  });
}

async function writeScanChunk(tee: PassThrough, buffer: Buffer): Promise<void> {
  if (tee.destroyed) throw scanClosedError(tee);
  if (!tee.write(buffer)) await waitForScanDrain(tee);
}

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
  // Destruction can race the pump's per-write error listener. Errors remain
  // propagated through the pump/scan promises; this listener only prevents
  // the stream itself from turning that race into an uncaught exception.
  tee.on('error', () => undefined);
  const scanPromise = input.scanPort.scan(tee);
  let bytes = 0;
  const pump = (async () => {
    try {
      for await (const chunk of input.stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buffer);
        bytes += buffer.length;
        await writeScanChunk(tee, buffer);
      }
      tee.end();
    } catch (error) {
      tee.destroy(error instanceof Error ? error : new Error('stream failed'));
      throw error;
    }
  })();
  // Keep the pump rejection observed even when the scanner fails first; the
  // original pump is still awaited below so cleanup ordering stays explicit.
  const pumpSettled = pump.catch(() => undefined);
  let scanned: ScanOutcome;
  try {
    scanned = await scanPromise.catch((error: unknown) => {
      const unavailable =
        error instanceof ClamdUnavailableError
          ? error
          : new ClamdUnavailableError();
      // A large source stream can otherwise remain wedged behind the tee's
      // backpressure after clamd has already failed; a stalled source can
      // wait forever for another byte. Destroy both sides so the drain waiter
      // and the source iterator close instead of leaking the pass.
      tee.destroy(unavailable);
      input.stream.destroy(unavailable);
      throw unavailable;
    });
  } catch (error) {
    await pumpSettled;
    throw error;
  }
  try {
    await pump;
  } catch {
    throw new ClamdUnavailableError();
  }
  if (
    bytes !== input.expectedSizeBytes ||
    hash.digest('hex') !== input.expectedSha256Hex
  )
    return 'checksum_mismatch';
  return scanned;
}
