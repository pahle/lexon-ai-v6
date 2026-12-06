// S5 storage contract against pinned SeaweedFS 4.51. Enforcement behaviors
// are pinned as measured against the pinned image (evidence: task-5.md):
// checksum 200/400-BadDigest/403, content-type 200/403/403, content-length
// 200/403. If a future image changes behavior this spec fails loudly.
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { S3Storage } from '../../src/infrastructure/storage/index.js';
import {
  S3Client,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  GetObjectCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  ListMultipartUploadsCommand,
  PutBucketLifecycleConfigurationCommand,
  GetBucketLifecycleConfigurationCommand,
  DeleteBucketLifecycleCommand,
  PutBucketCorsCommand,
} from '@aws-sdk/client-s3';

const sha256b64 = (body: Uint8Array) =>
  createHash('sha256').update(body).digest('base64');
const bytes = new Uint8Array([1, 2, 3, 4, 5]);

function rawClient(services: {
  s3: { endpoint: string; credentials: never; bucket: string };
}) {
  return new S3Client({
    endpoint: services.s3.endpoint,
    credentials: services.s3.credentials,
    region: 'us-east-1',
    forcePathStyle: true,
    maxAttempts: 1,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

test('checksum-signed presigned PUT enforces the digest and the header presence', async ({
  services,
}) => {
  const storage = new S3Storage({
    ...services.s3,
    region: 'us-east-1',
    publicEndpoint: services.s3.endpoint,
  });
  const key = randomUUID();
  const checksum = sha256b64(bytes);
  try {
    const url = await storage.presignPut(key, {
      expiresInSeconds: 60,
      checksumSha256Base64: checksum,
    });
    const correct = await fetch(url, {
      method: 'PUT',
      body: bytes,
      headers: { 'x-amz-checksum-sha256': checksum },
    });
    expect(correct.status).toBe(200);
    expect(await storage.get(key)).toEqual(bytes);

    const wrong = await fetch(
      await storage.presignPut(randomUUID(), {
        expiresInSeconds: 60,
        checksumSha256Base64: checksum,
      }),
      {
        method: 'PUT',
        body: new Uint8Array([9, 9, 9, 9, 9]),
        headers: { 'x-amz-checksum-sha256': checksum },
      },
    );
    expect(wrong.status).toBe(400);
    expect((await wrong.text()).match(/<Code>([^<]+)</)?.[1]).toBe('BadDigest');

    const omitted = await fetch(
      await storage.presignPut(randomUUID(), {
        expiresInSeconds: 60,
        checksumSha256Base64: checksum,
      }),
      { method: 'PUT', body: bytes },
    );
    expect(omitted.status).toBe(403);
  } finally {
    await storage.close();
  }
});

test('content-type-signed presigned PUT requires the exact type', async ({
  services,
}) => {
  const storage = new S3Storage({
    ...services.s3,
    region: 'us-east-1',
    publicEndpoint: services.s3.endpoint,
  });
  try {
    const sign = () =>
      storage.presignPut(randomUUID(), {
        expiresInSeconds: 60,
        contentType: 'application/pdf',
      });
    const correct = await fetch(await sign(), {
      method: 'PUT',
      body: bytes,
      headers: { 'content-type': 'application/pdf' },
    });
    expect(correct.status).toBe(200);
    const wrong = await fetch(await sign(), {
      method: 'PUT',
      body: bytes,
      headers: { 'content-type': 'text/plain' },
    });
    expect(wrong.status).toBe(403);
    const omitted = await fetch(await sign(), { method: 'PUT', body: bytes });
    expect(omitted.status).toBe(403);
  } finally {
    await storage.close();
  }
});

test('content-length-signed presigned PUT requires the exact length', async ({
  services,
}) => {
  const storage = new S3Storage({
    ...services.s3,
    region: 'us-east-1',
    publicEndpoint: services.s3.endpoint,
  });
  try {
    const sign = () =>
      storage.presignPut(randomUUID(), {
        expiresInSeconds: 60,
        contentLength: bytes.byteLength,
      });
    const exact = await fetch(await sign(), { method: 'PUT', body: bytes });
    expect(exact.status).toBe(200);
    const longer = await fetch(await sign(), {
      method: 'PUT',
      body: new Uint8Array([1, 2, 3, 4, 5, 6]),
    });
    expect(longer.status).toBe(403);
  } finally {
    await storage.close();
  }
});

test('multipart upload creates, lists, uploads, completes and aborts beyond 5 MiB', async ({
  services,
}) => {
  const client = rawClient(services as never);
  const bucket = services.s3.bucket;
  try {
    const key = randomUUID();
    const create = await client.send(
      new CreateMultipartUploadCommand({ Bucket: bucket, Key: key }),
    );
    expect(create.UploadId).toBeTruthy();
    const listed = await client.send(
      new ListMultipartUploadsCommand({ Bucket: bucket }),
    );
    expect(
      (listed.Uploads ?? []).some((u) => u.UploadId === create.UploadId),
    ).toBe(true);
    const part = await client.send(
      new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: create.UploadId!,
        PartNumber: 1,
        Body: new Uint8Array(6 * 1024 * 1024).fill(7),
      }),
    );
    expect(part.ETag).toBeTruthy();
    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: create.UploadId!,
        MultipartUpload: { Parts: [{ PartNumber: 1, ETag: part.ETag }] },
      }),
    );
    const head = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    expect(head.ContentLength).toBe(6 * 1024 * 1024);

    const orphan = await client.send(
      new CreateMultipartUploadCommand({ Bucket: bucket, Key: randomUUID() }),
    );
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: bucket,
        Key: orphan.Key!,
        UploadId: orphan.UploadId!,
      }),
    );
    const after = await client.send(
      new ListMultipartUploadsCommand({ Bucket: bucket }),
    );
    expect(
      (after.Uploads ?? []).some((u) => u.UploadId === orphan.UploadId),
    ).toBe(false);
  } finally {
    client.destroy();
  }
});

test('lifecycle configuration for the quarantine prefix is accepted round-trip', async ({
  services,
}) => {
  const client = rawClient(services as never);
  const bucket = services.s3.bucket;
  try {
    await client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'quarantine-expiry',
              Status: 'Enabled',
              Filter: { Prefix: 'quarantine/' },
              Expiration: { Days: 1 },
            },
          ],
        },
      }),
    );
    const got = await client.send(
      new GetBucketLifecycleConfigurationCommand({ Bucket: bucket }),
    );
    expect(got.Rules).toHaveLength(1);
    expect(got.Rules?.[0]).toMatchObject({
      ID: 'quarantine-expiry',
      Status: 'Enabled',
      Filter: { Prefix: 'quarantine/' },
      Expiration: { Days: 1 },
    });
    // Configuration acceptance is the contract: expiry itself is operational
    // reliance documented in evidence, never a slept-through assertion.
    await client.send(new DeleteBucketLifecycleCommand({ Bucket: bucket }));
    await expect(
      client.send(
        new GetBucketLifecycleConfigurationCommand({ Bucket: bucket }),
      ),
    ).rejects.toMatchObject({ name: 'NoSuchLifecycleConfiguration' });
  } finally {
    client.destroy();
  }
});

test('bucket CORS accepts a browser-style preflight for the upload headers', async ({
  services,
}) => {
  const client = rawClient(services as never);
  const bucket = services.s3.bucket;
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedMethods: ['PUT', 'GET'],
              AllowedOrigins: ['https://lexon.example'],
              AllowedHeaders: ['content-type', 'x-amz-checksum-sha256'],
              MaxAgeSeconds: 600,
            },
          ],
        },
      }),
    );
    const preflight = await fetch(
      `${services.s3.endpoint}/${bucket}/${randomUUID()}`,
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://lexon.example',
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers':
            'content-type,x-amz-checksum-sha256',
        },
      },
    );
    expect(preflight.status).toBe(200);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'https://lexon.example',
    );
    expect(preflight.headers.get('access-control-allow-headers')).toContain(
      'content-type',
    );
    const foreign = await fetch(
      `${services.s3.endpoint}/${bucket}/${randomUUID()}`,
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example',
          'Access-Control-Request-Method': 'PUT',
        },
      },
    );
    expect(foreign.headers.get('access-control-allow-origin')).not.toBe(
      'https://evil.example',
    );
  } finally {
    client.destroy();
  }
});

test('single range reads return exactly the requested span', async ({
  services,
}) => {
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const client = rawClient(services as never);
  const key = randomUUID();
  try {
    await storage.put(key, bytes);
    expect(await storage.get(key, { start: 1, endInclusive: 3 })).toEqual(
      new Uint8Array([2, 3, 4]),
    );
    const ranged = await client.send(
      new GetObjectCommand({
        Bucket: services.s3.bucket,
        Key: key,
        Range: 'bytes=1-3',
      }),
    );
    expect(ranged.$metadata.httpStatusCode).toBe(206);
  } finally {
    await storage.close();
    client.destroy();
  }
});

test('expired presigned URLs are rejected', async ({ services }) => {
  const storage = new S3Storage({
    ...services.s3,
    region: 'us-east-1',
    publicEndpoint: services.s3.endpoint,
  });
  try {
    const url = await storage.presignPut(randomUUID(), {
      expiresInSeconds: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const expired = await fetch(url, { method: 'PUT', body: bytes });
    expect(expired.status).toBe(403);
  } finally {
    await storage.close();
  }
});
