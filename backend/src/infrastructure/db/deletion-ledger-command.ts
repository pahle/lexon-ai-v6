// F20 task 4 (spec S5): deletion-ledger export/replay CLI. Prints K3
// summary JSON only — never row content, never secret material.
//   node deletion-ledger-command.js export --output <path>
//   node deletion-ledger-command.js replay --input <path>
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Redis } from 'ioredis';
import pino from 'pino';
import { parseDeletionLedgerJsonl } from '@lexon/contracts';
import { resolveSecretEnv } from '../../config/secret-env.js';
import {
  exportDeletionLedger,
  replayDeletionLedger,
} from './deletion-ledger-replay.js';

function required(env: Record<string, string | undefined>, key: string) {
  const value = env[key];
  if (!value) throw new Error('Missing storage configuration');
  return value;
}

function parseArgs(argv: string[]): {
  command: 'export' | 'replay';
  path: string;
} {
  const [command, ...rest] = argv;
  if (command !== 'export' && command !== 'replay')
    throw new Error('Invalid deletion ledger command');
  const flag = command === 'export' ? '--output' : '--input';
  const index = rest.indexOf(flag);
  const path = index >= 0 ? rest[index + 1] : undefined;
  if (!path) throw new Error('Invalid deletion ledger arguments');
  return { command, path };
}

export async function runDeletionLedgerCommand(
  argv: string[],
  inputEnv: Record<string, string | undefined>,
): Promise<Record<string, unknown>> {
  const env = resolveSecretEnv(inputEnv);
  const { command, path } = parseArgs(argv);
  const migratorUrl = required(env, 'DATABASE_MIGRATOR_URL');
  if (command === 'export') {
    const result = await exportDeletionLedger({
      migratorUrl,
      outputPath: path,
    });
    return { event: 'deletion_ledger_exported', count: result.count };
  }
  const client = new S3Client({
    endpoint: required(env, 'S3_ENDPOINT'),
    region: env.S3_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: required(env, 'S3_ACCESS_KEY'),
      secretAccessKey: required(env, 'S3_SECRET_KEY'),
    },
    forcePathStyle: true,
    maxAttempts: 1,
  });
  const bucket = required(env, 'S3_BUCKET');
  const storage = {
    async deleteObject(key: string): Promise<void> {
      try {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: key }),
        );
      } catch (error) {
        const code =
          (error as { name?: string; $metadata?: { httpStatusCode?: number } })
            .name ?? '';
        const status = (error as { $metadata?: { httpStatusCode?: number } })
          .$metadata?.httpStatusCode;
        if (code === 'NoSuchKey' || code === 'NotFound' || status === 404)
          return;
        throw new Error('Object deletion failed', { cause: error });
      }
    },
    async objectExists(key: string): Promise<boolean> {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        const code = (error as { name?: string }).name ?? '';
        const status = (error as { $metadata?: { httpStatusCode?: number } })
          .$metadata?.httpStatusCode;
        if (code === 'NoSuchKey' || code === 'NotFound' || status === 404)
          return false;
        throw new Error('Object probe failed', { cause: error });
      }
    },
  };
  const jsonl = await readFile(path, 'utf8');
  const needsKeyspace = parseDeletionLedgerJsonl(jsonl).some(
    (entry) =>
      entry.schemaVersion === 2 &&
      entry.streamKeys.length + entry.cacheKeys.length > 0,
  );
  const valkey = needsKeyspace
    ? new Redis(required(env, 'VALKEY_STREAMS_URL'), {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      })
    : undefined;
  await valkey?.connect();
  const keyspace = valkey
    ? {
        async deleteKey(key: string): Promise<void> {
          await valkey.del(key);
        },
        async keyExists(key: string): Promise<boolean> {
          return (await valkey.exists(key)) === 1;
        },
      }
    : undefined;
  try {
    const result = await replayDeletionLedger({
      migratorUrl,
      storage,
      ...(keyspace ? { keyspace } : {}),
      jsonl,
    });
    return { event: 'deletion_ledger_replayed', ...result };
  } finally {
    valkey?.disconnect();
    client.destroy();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const summary = await runDeletionLedgerCommand(
      process.argv.slice(2),
      process.env,
    );
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } catch {
    pino({ base: { operation: 'deletion_ledger' } }).error({
      event: 'deletion_ledger_command_failed',
    });
    process.exitCode = 1;
  }
}
