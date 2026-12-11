import { pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketCorsCommand,
} from '@aws-sdk/client-s3';
import pino from 'pino';
import { resolveSecretEnv } from '../../config/secret-env.js';
export async function provisionStorage(
  env: Record<string, string | undefined>,
): Promise<void> {
  env = resolveSecretEnv(env);
  const value = (key: string) => {
    if (!env[key]) throw new Error('Missing storage setup configuration');
    return env[key];
  };
  const client = new S3Client({
    endpoint: value('S3_ENDPOINT'),
    region: value('S3_REGION'),
    credentials: {
      accessKeyId: value('S3_ACCESS_KEY'),
      secretAccessKey: value('S3_SECRET_KEY'),
    },
    forcePathStyle: true,
    maxAttempts: 1,
  });
  const bucket = value('S3_BUCKET');
  try {
    let ready = false;
    for (let attempt = 0; attempt < 30 && !ready; attempt++) {
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(2000),
        });
        ready = true;
      } catch {
        /* Probe bucket creation or gateway startup without exposing SDK details. */
      }
      if (ready) break;
      try {
        await client.send(new CreateBucketCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(2000),
        });
        ready = true;
      } catch {
        if (attempt === 29) throw new Error('Storage setup failed');
        await setTimeout(250);
      }
    }
    // Quarantine objects are upload-session staging only: anything left at
    // the prefix expires after 24h. Expiry itself is operational reliance on
    // the gateway; rule acceptance is pinned in the S5 contract spec.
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
        { abortSignal: AbortSignal.timeout(5000) },
      );
    } catch {
      throw new Error('Storage setup failed');
    }
    // Browser uploads PUT directly to the presigned object URL, so the
    // bucket must explicitly allow the app origin — browsers preflight the
    // cross-origin write. No configured origins means no rules at all:
    // preflight fails closed rather than open. The PUT-only method set is
    // the exact upload need; reads go through the API, never the browser.
    const origins = (env.S3_CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
    if (origins.length > 0) {
      try {
        await client.send(
          new PutBucketCorsCommand({
            Bucket: bucket,
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedOrigins: origins,
                  AllowedMethods: ['PUT'],
                  // Both signed headers the upload carries: content-type
                  // and the checksum the presign binds.
                  AllowedHeaders: ['content-type', 'x-amz-checksum-sha256'],
                  MaxAgeSeconds: 300,
                },
              ],
            },
          }),
          { abortSignal: AbortSignal.timeout(5000) },
        );
      } catch {
        throw new Error('Storage setup failed');
      }
    }
  } finally {
    client.destroy();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await provisionStorage(process.env);
  } catch {
    pino({ base: { operation: 'storage_setup' } }).error({
      event: 'setup_failed',
    });
    process.exitCode = 1;
  }
}
