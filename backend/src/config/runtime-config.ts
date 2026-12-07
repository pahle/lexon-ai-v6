import { isAbsolute } from 'node:path';
import { z } from 'zod';

import { RuntimeConfigurationError } from './configuration-error.js';
import { readAuthConfig, type AuthConfig } from './auth-config.js';
import { readAiConfig, type AiConfig } from './ai-config.js';
import { readChatConfig, type ChatConfig } from './chat-config.js';
export { RuntimeConfigurationError } from './configuration-error.js';
export type RuntimeName =
  'api' | 'ai-worker' | 'document-worker' | 'dispatcher';
const positive = (fallback: number) =>
  z.coerce.number().int().positive().finite().default(fallback);
const url = (protocols: string[]) =>
  z
    .string()
    .url()
    .refine(
      (value) =>
        URL.canParse(value) && protocols.includes(new URL(value).protocol),
    );
// An empty environment value means the optional variable was left unset.
const blankMeansUnset = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema.optional(),
  );
const common = z.object({
  DATABASE_APP_URL: url(['postgres:', 'postgresql:']),
  DATABASE_POOL_MAX: positive(5),
  QUEUE_PREFIX: z.string().min(1).default('bull'),
  JOB_RECEIPT_RETENTION_SECONDS: positive(2592000),
  DATABASE_STATEMENT_TIMEOUT_MS: positive(10000),
  VALKEY_QUEUE_URL: url(['redis:', 'rediss:']),
  VALKEY_STREAMS_URL: url(['redis:', 'rediss:']),
  VALKEY_LIMITER_URL: url(['redis:', 'rediss:']),
  HEALTH_FILE: z
    .string()
    .min(1)
    .refine(isAbsolute)
    .default('/run/lexon/health/status.json'),
  HEALTH_WRITE_INTERVAL_MS: positive(5000),
  HEALTH_STALE_MS: positive(20000),
  DEPENDENCY_TIMEOUT_MS: positive(2000),
  LEXON_OTEL_COLLECTOR_URL: blankMeansUnset(z.url()),
});
const storageSchema = z.object({
  S3_ENDPOINT: url(['http:', 'https:']),
  S3_PUBLIC_ENDPOINT: url(['http:', 'https:']).optional(),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_REGION: z.string().min(1),
});
const dispatcherSchema = z.object({
  DISPATCHER_POLL_MS: positive(1000),
  DISPATCHER_RETRY_BASE_MS: positive(250),
  DISPATCHER_RETRY_CAP_MS: positive(30000),
  DISPATCHER_BATCH_SIZE: positive(20),
  DISPATCHER_LEASE_MS: positive(15000),
  QUEUE_ENQUEUE_TIMEOUT_MS: positive(2000),
});
const apiSchema = z.object({
  PORT: positive(3001).refine((port) => port <= 65535),
});

function read<S extends z.ZodType>(
  schema: S,
  env: Record<string, string | undefined>,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
    ];
    throw new RuntimeConfigurationError(fields);
  }
  return result.data;
}

function readCommon(env: Record<string, string | undefined>) {
  const values = read(common, env);
  if (
    values.HEALTH_STALE_MS <=
    values.HEALTH_WRITE_INTERVAL_MS + values.DEPENDENCY_TIMEOUT_MS
  ) {
    throw new RuntimeConfigurationError(['HEALTH_STALE_MS']);
  }
  return {
    queuePrefix: values.QUEUE_PREFIX,
    jobs: { receiptRetentionSeconds: values.JOB_RECEIPT_RETENTION_SECONDS },
    database: {
      appUrl: values.DATABASE_APP_URL,
      poolMax: values.DATABASE_POOL_MAX,
      statementTimeoutMs: values.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    valkey: {
      queueUrl: values.VALKEY_QUEUE_URL,
      streamsUrl: values.VALKEY_STREAMS_URL,
      limiterUrl: values.VALKEY_LIMITER_URL,
    },
    health: {
      path: values.HEALTH_FILE,
      writeIntervalMs: values.HEALTH_WRITE_INTERVAL_MS,
      staleMs: values.HEALTH_STALE_MS,
      dependencyTimeoutMs: values.DEPENDENCY_TIMEOUT_MS,
    },
    otelCollectorUrl: values.LEXON_OTEL_COLLECTOR_URL,
  };
}
function readStorage(env: Record<string, string | undefined>) {
  const values = read(storageSchema, env);
  return {
    endpoint: values.S3_ENDPOINT,
    publicEndpoint: values.S3_PUBLIC_ENDPOINT ?? values.S3_ENDPOINT,
    bucket: values.S3_BUCKET,
    accessKey: values.S3_ACCESS_KEY,
    secretKey: values.S3_SECRET_KEY,
    region: values.S3_REGION,
  };
}
const documentObjectKeysSchema = z.object({
  // base64-encoded 32-byte key-encryption key for document objects. No
  // default: deployments generate their own, and the key id travels with
  // every wrapped organization DEK so rotation never guesses.
  DOCUMENT_OBJECT_KEK: z
    .string()
    .min(1)
    .refine((value) => {
      try {
        return Buffer.from(value, 'base64').length === 32;
      } catch {
        return false;
      }
    }),
  DOCUMENT_OBJECT_KEK_KID: z.string().min(1),
});
function readDocumentObjectKeys(env: Record<string, string | undefined>) {
  const values = read(documentObjectKeysSchema, env);
  return {
    kek: new Uint8Array(Buffer.from(values.DOCUMENT_OBJECT_KEK, 'base64')),
    kekKid: values.DOCUMENT_OBJECT_KEK_KID,
  };
}
const documentsSchema = z.object({
  // §7.7 sweep cadence for the document worker. Bounded: tighter than a
  // second turns the sweep into a hot loop against object storage; looser
  // than an hour defeats the backstop purpose (the lifecycle rule already
  // expires bytes at 24h — reconciliation must converge records well
  // inside that window).
  DOCUMENT_RECONCILE_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(60000),
  // clamd lives on the isolated sandbox network; the daemon address is
  // infrastructure wiring, never user-facing or logged.
  CLAMD_HOST: z.string().min(1).default('clamd'),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  DOCUMENT_IMG2PDF_PYTHON: z
    .string()
    .min(1)
    .default('/opt/lexon/ocr-venv/bin/python'),
  DOCUMENT_IMG2PDF_RUNNER: z
    .string()
    .min(1)
    .default('/opt/lexon/ocr-driver/img2pdf_convert.py'),
  DOCUMENT_IMAGE_CONVERSION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(300000)
    .default(60000),
  DOCUMENT_IMAGE_DEFAULT_DPI: z.coerce
    .number()
    .int()
    .min(72)
    .max(1200)
    .default(300),
  DOCUMENT_IMAGE_MAX_MEGAPIXELS: z.coerce
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50),
  DOCUMENT_IMAGE_MAX_DIMENSION_PIXELS: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(32768),
  // The LibreOffice conversion sandbox lives on the isolated sandbox network
  // next to clamd; the address is infrastructure wiring, never user-facing
  // or logged.
  LIBREOFFICE_SANDBOX_HOST: z.string().min(1).default('libreoffice-sandbox'),
  LIBREOFFICE_SANDBOX_PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(8080),
  // The wrapper kill timeout the sandbox is deployed with (spec §3.5
  // invariant): the client timeout below must strictly exceed it so the
  // wrapper always answers first and a killed conversion arrives as the
  // distinct timeout outcome rather than a client abort.
  LIBREOFFICE_KILL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(600000)
    .default(120000),
  LIBREOFFICE_CLIENT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(600000)
    .default(150000),
});
function readDocuments(env: Record<string, string | undefined>) {
  const values = read(documentsSchema, env);
  if (
    values.LIBREOFFICE_CLIENT_TIMEOUT_MS <= values.LIBREOFFICE_KILL_TIMEOUT_MS
  )
    throw new RuntimeConfigurationError(['LIBREOFFICE_CLIENT_TIMEOUT_MS']);
  return {
    reconcileIntervalMs: values.DOCUMENT_RECONCILE_INTERVAL_MS,
    clamdHost: values.CLAMD_HOST,
    clamdPort: values.CLAMD_PORT,
    img2pdfPython: values.DOCUMENT_IMG2PDF_PYTHON,
    img2pdfRunner: values.DOCUMENT_IMG2PDF_RUNNER,
    imageConversionTimeoutMs: values.DOCUMENT_IMAGE_CONVERSION_TIMEOUT_MS,
    imageDefaultDpi: values.DOCUMENT_IMAGE_DEFAULT_DPI,
    imageLimits: {
      maxMegapixels: values.DOCUMENT_IMAGE_MAX_MEGAPIXELS,
      maxDimensionPixels: values.DOCUMENT_IMAGE_MAX_DIMENSION_PIXELS,
    },
    libreofficeHost: values.LIBREOFFICE_SANDBOX_HOST,
    libreofficePort: values.LIBREOFFICE_SANDBOX_PORT,
    libreofficeKillTimeoutMs: values.LIBREOFFICE_KILL_TIMEOUT_MS,
    libreofficeClientTimeoutMs: values.LIBREOFFICE_CLIENT_TIMEOUT_MS,
  };
}
function readDispatcher(env: Record<string, string | undefined>) {
  const values = read(dispatcherSchema, env);
  if (
    values.DISPATCHER_RETRY_CAP_MS < values.DISPATCHER_RETRY_BASE_MS ||
    values.DISPATCHER_LEASE_MS <= values.QUEUE_ENQUEUE_TIMEOUT_MS
  )
    throw new RuntimeConfigurationError([
      'DISPATCHER_RETRY_CAP_MS',
      'DISPATCHER_LEASE_MS',
    ]);
  return {
    pollMs: values.DISPATCHER_POLL_MS,
    retryBaseMs: values.DISPATCHER_RETRY_BASE_MS,
    retryCapMs: values.DISPATCHER_RETRY_CAP_MS,
    batchSize: values.DISPATCHER_BATCH_SIZE,
    leaseMs: values.DISPATCHER_LEASE_MS,
    enqueueTimeoutMs: values.QUEUE_ENQUEUE_TIMEOUT_MS,
  };
}

type CommonConfig = ReturnType<typeof readCommon>;
export type RuntimeConfig =
  | (CommonConfig & {
      runtime: 'api';
      storage: ReturnType<typeof readStorage>;
      documentObjectKeys: ReturnType<typeof readDocumentObjectKeys>;
      port: number;
      auth: AuthConfig;
      ai: AiConfig;
      chat: ChatConfig;
    })
  | (CommonConfig & {
      runtime: 'document-worker';
      storage: ReturnType<typeof readStorage>;
      documentObjectKeys: ReturnType<typeof readDocumentObjectKeys>;
      documents: ReturnType<typeof readDocuments>;
    })
  | (CommonConfig & {
      runtime: 'dispatcher';
      dispatcher: ReturnType<typeof readDispatcher>;
    })
  | (CommonConfig & {
      runtime: 'ai-worker';
      ai: AiConfig;
      chat: ChatConfig;
    });
export type ApiConfig = Extract<RuntimeConfig, { runtime: 'api' }>;
export function loadRuntimeConfig<R extends RuntimeName>(
  runtime: R,
  env: Record<string, string | undefined>,
): Extract<RuntimeConfig, { runtime: R }>;
export function loadRuntimeConfig(
  runtime: RuntimeName,
  env: Record<string, string | undefined>,
): RuntimeConfig {
  const config = readCommon(env);
  switch (runtime) {
    case 'api':
      return {
        ...config,
        runtime,
        storage: readStorage(env),
        documentObjectKeys: readDocumentObjectKeys(env),
        port: read(apiSchema, env).PORT,
        auth: readAuthConfig(env),
        ai: readAiConfig(env),
        chat: readChatConfig(env),
      };
    case 'document-worker':
      return {
        ...config,
        runtime,
        storage: readStorage(env),
        documentObjectKeys: readDocumentObjectKeys(env),
        documents: readDocuments(env),
      };
    case 'dispatcher':
      return { ...config, runtime, dispatcher: readDispatcher(env) };
    case 'ai-worker':
      return {
        ...config,
        runtime,
        ai: readAiConfig(env),
        chat: readChatConfig(env),
      };
  }
}
