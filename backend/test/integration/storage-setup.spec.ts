import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { provisionStorage } from '../../src/infrastructure/storage/setup-command.js';
import {
  S3Client,
  GetBucketLifecycleConfigurationCommand,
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
