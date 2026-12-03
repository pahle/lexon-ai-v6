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
  abstract presignPut(key: string, options: PresignPutOptions): Promise<string>;
  abstract check(): Promise<'up' | 'down'>;
  abstract close(): Promise<void>;
}
