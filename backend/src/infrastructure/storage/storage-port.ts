export interface PresignPutOptions {
  expiresInSeconds: number;
  contentType?: string;
  contentLength?: number;
  checksumSha256Base64?: string;
}

export abstract class StoragePort {
  abstract put(key: string, body: Uint8Array): Promise<void>;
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
