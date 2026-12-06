import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { provisionStorage } from '../../src/infrastructure/storage/setup-command.js';
import {
  S3Client,
  GetBucketLifecycleConfigurationCommand,
  GetBucketCorsCommand,
} from '@aws-sdk/client-s3';

test('storage provisioning applies the quarantine lifecycle rule idempotently', async ({
  services,
}) => {
  const env = {
    S3_ENDPOINT: services.s3.endpoint,
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: services.s3.credentials.accessKeyId,
    S3_SECRET_KEY: services.s3.credentials.secretAccessKey,
    S3_BUCKET: services.s3.bucket,
  };
  await provisionStorage(env);
  await provisionStorage(env);
  const client = new S3Client({
    endpoint: services.s3.endpoint,
    credentials: services.s3.credentials,
    region: 'us-east-1',
    forcePathStyle: true,
    maxAttempts: 1,
  });
  try {
    const got = await client.send(
      new GetBucketLifecycleConfigurationCommand({
        Bucket: services.s3.bucket,
      }),
    );
    expect(got.Rules).toHaveLength(1);
    expect(got.Rules?.[0]).toMatchObject({
      ID: 'quarantine-expiry',
      Status: 'Enabled',
      Filter: { Prefix: 'quarantine/' },
      Expiration: { Days: 1 },
    });
  } finally {
    client.destroy();
  }
});

test('storage provisioning applies browser-upload CORS only when origins are configured', async ({
  services,
}) => {
  const env = {
    S3_ENDPOINT: services.s3.endpoint,
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: services.s3.credentials.accessKeyId,
    S3_SECRET_KEY: services.s3.credentials.secretAccessKey,
    S3_BUCKET: services.s3.bucket,
  };
  const client = new S3Client({
    endpoint: services.s3.endpoint,
    credentials: services.s3.credentials,
    region: 'us-east-1',
    forcePathStyle: true,
    maxAttempts: 1,
  });
  try {
    // No origins configured — the bucket must carry no CORS rules, so a
    // browser preflight fails closed rather than open.
    await provisionStorage(env);
    const absent = await client
      .send(new GetBucketCorsCommand({ Bucket: services.s3.bucket }))
      .catch((error: unknown) => error);
    expect(absent).toBeInstanceOf(Error);

    // Configured origins provision exactly those origins with the methods
    // the upload flow needs — PUT for the presigned object write, nothing
    // broader. Idempotent across repeated boots.
    const configured = {
      ...env,
      S3_CORS_ORIGINS: 'http://127.0.0.1:52979,https://app.example.com',
    };
    await provisionStorage(configured);
    await provisionStorage(configured);
    const got = await client.send(
      new GetBucketCorsCommand({ Bucket: services.s3.bucket }),
    );
    expect(got.CORSRules).toHaveLength(1);
    expect(got.CORSRules?.[0]).toMatchObject({
      AllowedOrigins: ['http://127.0.0.1:52979', 'https://app.example.com'],
      AllowedMethods: ['PUT'],
      // The browser sends both signed headers; the preflight must allow
      // them or the upload dies before it starts.
      AllowedHeaders: ['content-type', 'x-amz-checksum-sha256'],
    });
  } finally {
    client.destroy();
  }
});
