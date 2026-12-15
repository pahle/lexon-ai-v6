import { isAbsolute } from 'node:path';
import { z } from 'zod';

import { readTelemetryConfig } from './telemetry-config.js';
import { RuntimeConfigurationError } from './configuration-error.js';
import { resolveSecretEnv } from './secret-env.js';
import { readAuthConfig, type AuthConfig } from './auth-config.js';
import { readAiConfig, type AiConfig } from './ai-config.js';
import {
  readWebresearchConfig,
  type WebresearchConfig,
} from '../modules/webresearch/webresearch-config.js';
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
  EDITOR_WORKER_POOL_SIZE: positive(1),
  EDITOR_WORKER_QUEUE_LIMIT: positive(20),
  EDITOR_WORKER_TIMEOUT_MS: positive(30000),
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
    editor: {
      workerPoolSize: values.EDITOR_WORKER_POOL_SIZE,
      workerQueueLimit: values.EDITOR_WORKER_QUEUE_LIMIT,
      workerTimeoutMs: values.EDITOR_WORKER_TIMEOUT_MS,
    },
    telemetry: readTelemetryConfig(env),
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
  // F7.1 §4: OCR orchestration knobs. The per-version page cap (§4.3: 500
  // pages — a version at the cap is OCRed partially and completes
  // `done_partial`) and the per-org rolling 24h allowance interact through
  // the anti-deadlock invariant validated in readDocuments below (M6).
  DOCUMENT_OCR_PAGE_CAP: z.coerce.number().int().min(1).max(2000).default(500),
  // F7.1 task 10b: one OCRmyPDF child processes at most this many selected
  // pages. Each batch is checkpointed before the next begins; the measured
  // cgroup bound determining the default is recorded in the acceptance ledger.
  DOCUMENT_OCR_BATCH_PAGES: z.coerce
    .number()
    .int()
    .min(1)
    .max(2000)
    .default(15),
  DOCUMENT_OCR_ORG_ALLOWANCE_PAGES: z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(2000),
  DOCUMENT_OCR_ALLOWANCE_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(604800)
    .default(86400),
  // §4.9: lane concurrency is the isolation mechanism keeping OCR load off
  // the chat/search capacity gates — default one, configuration may raise
  // to at most two.
  DOCUMENT_OCR_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
  DOCUMENT_CONVERT_CONCURRENCY: z.coerce
    .number()
    .int()
    .min(1)
    .max(2)
    .default(1),
  DOCUMENT_OCR_PYTHON: z
    .string()
    .min(1)
    .default('/opt/lexon/ocr-venv/bin/python'),
  DOCUMENT_OCR_DRIVER: z
    .string()
    .min(1)
    .default('/opt/lexon/ocr-driver/ocr_driver.py'),
  // A 500-page OCRmyPDF run is slow by nature; the job-level timeout bounds
  // it generously. Per-page tesseract timeout stays inside the driver.
  DOCUMENT_OCR_JOB_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(60000)
    .max(7200000)
    .default(1800000),
  DOCUMENT_OCR_MEMORY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .safe()
    .optional(),
  DOCUMENT_OCR_JOBS: z.coerce.number().int().min(1).max(4).default(1),
  DOCUMENT_OCR_TESSERACT_TIMEOUT_SEC: z.coerce
    .number()
    .int()
    .min(10)
    .max(1800)
    .default(180),
  DOCUMENT_OCR_SKIP_BIG_MP: z.coerce.number().min(1).max(2000).default(250),
  DOCUMENT_OCR_CONFIDENCE_THRESHOLD: z.coerce
    .number()
    .int()
    .min(0)
    .max(100)
    .default(60),
  // §4.5: progress invalidations ride the F7 polling channel, throttled —
  // writes are coalesced to at most one per interval so a 500-page OCR
  // emits a handful of mutations rather than one per page.
  DOCUMENT_OCR_PROGRESS_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(60000)
    .default(2000),
});
function readDocuments(env: Record<string, string | undefined>) {
  const values = read(documentsSchema, env);
  if (
    values.LIBREOFFICE_CLIENT_TIMEOUT_MS <= values.LIBREOFFICE_KILL_TIMEOUT_MS
  )
    throw new RuntimeConfigurationError(['LIBREOFFICE_CLIENT_TIMEOUT_MS']);
  // M6 anti-deadlock: a version at the page cap consumes the full remaining
  // page count of the bucket atomically or nothing. If the cap exceeded the
  // org rolling allowance, a version at the cap could never fit and would
  // wait in `waiting_capacity` forever — fail startup closed instead.
  if (values.DOCUMENT_OCR_PAGE_CAP > values.DOCUMENT_OCR_ORG_ALLOWANCE_PAGES)
    throw new RuntimeConfigurationError(['DOCUMENT_OCR_PAGE_CAP']);
  // A batch larger than the version cap is never useful and violates the
  // bounded-incremental checkpoint contract — fail closed at startup.
  if (values.DOCUMENT_OCR_BATCH_PAGES > values.DOCUMENT_OCR_PAGE_CAP)
    throw new RuntimeConfigurationError(['DOCUMENT_OCR_BATCH_PAGES']);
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
    ocrPageCap: values.DOCUMENT_OCR_PAGE_CAP,
    ocrBatchPages: values.DOCUMENT_OCR_BATCH_PAGES,
    ocrOrgAllowancePages: values.DOCUMENT_OCR_ORG_ALLOWANCE_PAGES,
    ocrAllowanceWindowSeconds: values.DOCUMENT_OCR_ALLOWANCE_WINDOW_SECONDS,
    ocrConcurrency: values.DOCUMENT_OCR_CONCURRENCY,
    convertConcurrency: values.DOCUMENT_CONVERT_CONCURRENCY,
    ocrPython: values.DOCUMENT_OCR_PYTHON,
    ocrDriver: values.DOCUMENT_OCR_DRIVER,
    ocrJobTimeoutMs: values.DOCUMENT_OCR_JOB_TIMEOUT_MS,
    ocrMemoryLimitBytes: values.DOCUMENT_OCR_MEMORY_LIMIT_BYTES,
    ocrJobs: values.DOCUMENT_OCR_JOBS,
    ocrTesseractTimeoutSec: values.DOCUMENT_OCR_TESSERACT_TIMEOUT_SEC,
    ocrSkipBigMp: values.DOCUMENT_OCR_SKIP_BIG_MP,
    ocrConfidenceThreshold: values.DOCUMENT_OCR_CONFIDENCE_THRESHOLD,
    ocrProgressIntervalMs: values.DOCUMENT_OCR_PROGRESS_INTERVAL_MS,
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
      webresearch: WebresearchConfig;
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
      storage: ReturnType<typeof readStorage>;
      documentObjectKeys: ReturnType<typeof readDocumentObjectKeys>;
      ai: AiConfig;
      chat: ChatConfig;
      webresearch: WebresearchConfig;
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
  const resolvedEnv = resolveSecretEnv(env);
  const config = readCommon(resolvedEnv);
  switch (runtime) {
    case 'api':
      return {
        ...config,
        runtime,
        storage: readStorage(resolvedEnv),
        documentObjectKeys: readDocumentObjectKeys(resolvedEnv),
        port: read(apiSchema, resolvedEnv).PORT,
        auth: readAuthConfig(resolvedEnv),
        ai: readAiConfig(resolvedEnv),
        chat: readChatConfig(resolvedEnv),
        webresearch: readWebresearchConfig(resolvedEnv),
      };
    case 'document-worker':
      return {
        ...config,
        runtime,
        storage: readStorage(resolvedEnv),
        documentObjectKeys: readDocumentObjectKeys(resolvedEnv),
        documents: readDocuments(resolvedEnv),
      };
    case 'dispatcher':
      return { ...config, runtime, dispatcher: readDispatcher(resolvedEnv) };
    case 'ai-worker':
      return {
        ...config,
        runtime,
        storage: readStorage(resolvedEnv),
        documentObjectKeys: readDocumentObjectKeys(resolvedEnv),
        ai: readAiConfig(resolvedEnv),
        chat: readChatConfig(resolvedEnv),
        webresearch: readWebresearchConfig(resolvedEnv),
      };
  }
}
