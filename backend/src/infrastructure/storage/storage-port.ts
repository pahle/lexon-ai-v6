import type { Readable } from 'node:stream';

export interface PresignPutOptions {
  expiresInSeconds: number;
  contentType?: string;
  contentLength?: number;
  checksumSha256Base64?: string;
}

export abstract class StoragePort {
  abstract put(key: string, body: Uint8Array): Promise<void>;
  /** Streaming put with an exact already-known content length. The default
   * preserves correctness for simple test backends; production S3 overrides
   * it so multi-hundred-megabyte ciphertexts never materialize in the worker
   * merely to be uploaded. */
  async putStream(
    key: string,
    body: Readable,
    contentLength: number,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array>)
      chunks.push(Buffer.from(chunk));
    const bytes = Buffer.concat(chunks);
    if (bytes.length !== contentLength)
      throw new Error('Storage operation failed');
    await this.put(key, bytes);
  }
  abstract get(
    key: string,
    range?: { start: number; endInclusive: number },
  ): Promise<Uint8Array>;
  abstract delete(key: string): Promise<void>;
  /** Prefix listing for reconciliation sweeps; keys only with their storage
   * timestamps, fully paginated by the implementation. Never user-facing —
   * quarantine keys are operator data and stay out of responses and logs. */
  abstract list(
    prefix: string,
  ): Promise<readonly { key: string; lastModified: Date }[]>;
  /** Exact object metadata without body bytes; null when the key is absent.
   * Upload completion relies on this for the exact-size guarantee (spec §6.5). */
  abstract head(key: string): Promise<{ contentLength: number } | null>;
  abstract presignPut(key: string, options: PresignPutOptions): Promise<string>;
  abstract check(): Promise<'up' | 'down'>;
  abstract close(): Promise<void>;
}
