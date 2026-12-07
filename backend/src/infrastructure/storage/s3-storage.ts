import type { Readable } from 'node:stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StoragePort, type PresignPutOptions } from './storage-port.js';
export interface StorageOptions {
  endpoint: string;
  publicEndpoint?: string;
  bucket: string;
  region: string;
  credentials: { accessKeyId: string; secretAccessKey: string };
  healthTimeoutMs?: number;
}
export class S3Storage extends StoragePort {
  readonly #client: S3Client;
  readonly #signer: S3Client;
  constructor(private readonly options: StorageOptions) {
    super();
    const common = {
      region: options.region,
      credentials: options.credentials,
      forcePathStyle: true,
      maxAttempts: 1,
      requestHandler: { connectionTimeout: 2000, requestTimeout: 5000 },
    };
    this.#client = new S3Client({ ...common, endpoint: options.endpoint });
    this.#signer = new S3Client({
      ...common,
      // The presigner has no body yet; never sign a checksum for an empty body.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      endpoint: options.publicEndpoint ?? options.endpoint,
    });
  }
  async put(key: string, body: Uint8Array): Promise<void> {
    try {
      await this.#client.send(
        new PutObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          Body: body,
        }),
      );
    } catch {
      throw new Error('Storage operation failed');
    }
  }
  override async putStream(
    key: string,
    body: Readable,
    contentLength: number,
  ): Promise<void> {
    try {
      await this.#client.send(
        new PutObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          Body: body,
          ContentLength: contentLength,
        }),
      );
    } catch {
      throw new Error('Storage operation failed');
    }
  }
  async get(
    key: string,
    range?: { start: number; endInclusive: number },
  ): Promise<Uint8Array> {
    if (
      range &&
      (!Number.isSafeInteger(range.start) ||
        !Number.isSafeInteger(range.endInclusive) ||
        range.start < 0 ||
        range.endInclusive < range.start)
    )
      throw new Error('Invalid byte range');
    try {
      const result = await this.#client.send(
        new GetObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          ...(range
            ? { Range: `bytes=${range.start}-${range.endInclusive}` }
            : {}),
        }),
      );
      if (!result.Body) throw new Error('Empty response');
      return await result.Body.transformToByteArray();
    } catch (error) {
      // SDK causes may contain endpoints, object keys and signed request data.
      if (error instanceof Error && error.name === 'NoSuchKey') {
        // eslint-disable-next-line preserve-caught-error -- Boundary errors deliberately omit sensitive SDK causes.
        throw new Error('Object not found');
      }
      // eslint-disable-next-line preserve-caught-error -- Boundary errors deliberately omit sensitive SDK causes.
      throw new Error('Storage operation failed');
    }
  }
  async delete(key: string): Promise<void> {
    try {
      await this.#client.send(
        new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
    } catch {
      throw new Error('Storage operation failed');
    }
  }
  async list(
    prefix: string,
  ): Promise<readonly { key: string; lastModified: Date }[]> {
    const objects: { key: string; lastModified: Date }[] = [];
    let continuationToken: string | undefined;
    try {
      do {
        const page = await this.#client.send(
          new ListObjectsV2Command({
            Bucket: this.options.bucket,
            Prefix: prefix,
            MaxKeys: 1000,
            ...(continuationToken
              ? { ContinuationToken: continuationToken }
              : {}),
          }),
        );
        for (const entry of page.Contents ?? [])
          if (entry.Key && entry.LastModified)
            objects.push({ key: entry.Key, lastModified: entry.LastModified });
        continuationToken = page.IsTruncated
          ? page.NextContinuationToken
          : undefined;
      } while (continuationToken);
      return objects;
    } catch {
      throw new Error('Storage operation failed');
    }
  }
  async head(key: string): Promise<{ contentLength: number } | null> {
    try {
      const response = await this.#client.send(
        new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
      return { contentLength: response.ContentLength ?? 0 };
    } catch (error) {
      // HeadObject errors carry no body — the SDK surfaces absence as a
      // named NotFound/NoSuchKey or a bare 404 status depending on the
      // gateway; both mean the object is missing.
      const shape =
        typeof error === 'object' && error !== null
          ? (error as {
              name?: unknown;
              $metadata?: { httpStatusCode?: unknown };
            })
          : {};
      if (
        shape.name === 'NotFound' ||
        shape.name === 'NoSuchKey' ||
        shape.$metadata?.httpStatusCode === 404
      )
        return null;
      // eslint-disable-next-line preserve-caught-error -- Boundary errors deliberately omit sensitive SDK causes.
      throw new Error('Storage operation failed');
    }
  }
  async presignPut(key: string, options: PresignPutOptions): Promise<string> {
    if (
      !Number.isSafeInteger(options.expiresInSeconds) ||
      options.expiresInSeconds < 1 ||
      options.expiresInSeconds > 604800
    )
      throw new Error('Invalid presign expiry');
    if (options.contentType !== undefined && options.contentType.length === 0)
      throw new Error('Invalid presign content type');
    if (
      options.contentLength !== undefined &&
      (!Number.isSafeInteger(options.contentLength) ||
        options.contentLength < 0)
    )
      throw new Error('Invalid presign content length');
    if (
      options.checksumSha256Base64 !== undefined &&
      !/^[A-Za-z0-9+/]{43}=$/.test(options.checksumSha256Base64)
    )
      throw new Error('Invalid presign checksum');
    const signableHeaders = new Set<string>();
    if (options.contentType !== undefined) signableHeaders.add('content-type');
    if (options.contentLength !== undefined)
      signableHeaders.add('content-length');
    try {
      // ContentLength/ContentType/ChecksumSHA256 are documented PutObject
      // inputs; signing them binds the exact values into the signature.
      // SeaweedFS 4.51 enforcement is pinned in the S5 contract spec. Exact
      // size authority remains server-side HeadObject verification at
      // complete time regardless.
      const input = {
        Bucket: this.options.bucket,
        Key: key,
        ...(options.contentType !== undefined
          ? { ContentType: options.contentType }
          : {}),
        ...(options.contentLength !== undefined
          ? { ContentLength: options.contentLength }
          : {}),
        ...(options.checksumSha256Base64 !== undefined
          ? { ChecksumSHA256: options.checksumSha256Base64 }
          : {}),
      };
      return await getSignedUrl(this.#signer, new PutObjectCommand(input), {
        expiresIn: options.expiresInSeconds,
        ...(signableHeaders.size ? { signableHeaders } : {}),
        ...(options.checksumSha256Base64 !== undefined
          ? { unhoistableHeaders: new Set(['x-amz-checksum-sha256']) }
          : {}),
      });
    } catch {
      throw new Error('Storage operation failed');
    }
  }
  async check(): Promise<'up' | 'down'> {
    try {
      await this.#client.send(
        new HeadBucketCommand({ Bucket: this.options.bucket }),
        {
          abortSignal: AbortSignal.timeout(
            this.options.healthTimeoutMs ?? 2000,
          ),
        },
      );
      return 'up';
    } catch {
      return 'down';
    }
  }
  async close(): Promise<void> {
    this.#client.destroy();
    this.#signer.destroy();
  }
}
