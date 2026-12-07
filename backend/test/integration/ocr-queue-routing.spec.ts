// F7.1 plan task 10 steps 1-2 — the OCR/preview queue family. Routing matrix:
// document.ocr.v1 lands only on doc-ocr, document.preview.v1 only on
// doc-convert, document.process/cleanup only on document; every other pairing
// fails at enqueue. The document worker consumes all three document-family
// queues with configured concurrency 1 for the new lanes; the AI worker never
// touches them.
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { Queue } from 'bullmq';
import { test } from '../setup/file-services.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { JobExecutor } from '../../src/modules/platform/index.js';
import {
  QueueProducer,
  QueueConsumer,
} from '../../src/infrastructure/queue/index.js';
import type { JobEnvelope } from '../../src/infrastructure/db/index.js';
import { runtimeEnvironment } from '../setup/runtime-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { runtimeProviders } from '../../src/bootstrap/runtime-providers.js';

function ocrJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'document.ocr.v1',
    ctx: { orgId: randomUUID() },
    payload: { documentVersionId: randomUUID() },
  };
}

function previewJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'document.preview.v1',
    ctx: { orgId: randomUUID() },
    payload: { documentVersionId: randomUUID() },
  };
}

function processJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'document.process.v1',
    ctx: { orgId: randomUUID(), userId: randomUUID() },
    payload: { documentVersionId: randomUUID() },
  };
}

function cleanupJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'document.cleanup.v1',
    ctx: { orgId: randomUUID(), userId: randomUUID() },
    payload: { documentId: randomUUID() },
  };
}

function noopJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'platform.noop.v1',
    ctx: { orgId: randomUUID() },
    payload: { probeId: randomUUID() },
  };
}

test('document.ocr.v1 is accepted only on doc-ocr and refused elsewhere', async ({
  services,
}) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(ocrJob(), { queue: 'doc-ocr', timeoutMs: 2000 }),
    ).resolves.toBeUndefined();
    for (const queue of [
      'document',
      'doc-convert',
      'ai-interactive',
      'ai-batch',
    ] as const)
      await expect(
        producer.enqueue(ocrJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
  } finally {
    await producer.close();
  }
});

test('document.preview.v1 is accepted only on doc-convert and refused elsewhere', async ({
  services,
}) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(previewJob(), { queue: 'doc-convert', timeoutMs: 2000 }),
    ).resolves.toBeUndefined();
    for (const queue of [
      'document',
      'doc-ocr',
      'ai-interactive',
      'ai-batch',
    ] as const)
      await expect(
        producer.enqueue(previewJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
  } finally {
    await producer.close();
  }
});

test('document.process/cleanup stay on document and refuse the new lanes', async ({
  services,
}) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(processJob(), { queue: 'document', timeoutMs: 2000 }),
    ).resolves.toBeUndefined();
    await expect(
      producer.enqueue(cleanupJob(), { queue: 'document', timeoutMs: 2000 }),
    ).resolves.toBeUndefined();
    for (const queue of ['doc-ocr', 'doc-convert'] as const) {
      await expect(
        producer.enqueue(processJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
      await expect(
        producer.enqueue(cleanupJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
    }
    // AI-family isolation unchanged: platform jobs never land on the
    // document-family queues, and the new document types never land on AI
    // queues.
    for (const queue of ['document', 'doc-ocr', 'doc-convert'] as const)
      await expect(
        producer.enqueue(noopJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
  } finally {
    await producer.close();
  }
});

test('the document-worker consumer picks up doc-ocr and doc-convert jobs with concurrency 1', async ({
  services,
}) => {
  const prefix = `${services.queuePrefix}:${randomBytes(4).toString('hex')}`;
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix,
  });
  const first = ocrJob();
  const second = ocrJob();
  const preview = previewJob();
  await producer.enqueue(first, { queue: 'doc-ocr', timeoutMs: 2000 });
  await producer.enqueue(second, { queue: 'doc-ocr', timeoutMs: 2000 });
  await producer.enqueue(preview, { queue: 'doc-convert', timeoutMs: 2000 });
  // Use the production document-worker provider itself, not a hand-built
  // consumer: the lane split is only real if runtime composition subscribes
  // to all three document-family queues.
  const environment = runtimeEnvironment(
    services,
    `/tmp/lexon-ocr-routing-${randomUUID()}.json`,
  );
  environment.QUEUE_PREFIX = prefix;
  environment.DOCUMENT_OCR_CONCURRENCY = '1';
  environment.DOCUMENT_CONVERT_CONCURRENCY = '1';
  const config = loadRuntimeConfig('document-worker', environment);
  const provider = runtimeProviders(config).find(
    (candidate) =>
      typeof candidate === 'object' &&
      candidate !== null &&
      'provide' in candidate &&
      candidate.provide === QueueConsumer,
  ) as { useFactory?: (...dependencies: unknown[]) => unknown } | undefined;
  if (!provider?.useFactory)
    throw new Error('Document-worker QueueConsumer provider unavailable');
  const consumer = (await provider.useFactory(db)) as QueueConsumer;
  // Concurrency proof: the first OCR job blocks on a latch; the second OCR
  // job must not start while the first is held (concurrency 1), while the
  // preview job on its own lane is free to run.
  const started: string[] = [];
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted!: () => void;
  const firstIsRunning = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  let previewDone!: () => void;
  const previewRan = new Promise<void>((resolve) => {
    previewDone = resolve;
  });
  await consumer.start({
    resolve: (type: string) => ({
      strategy: 'cleanup-work',
      handle: async (envelope: JobEnvelope) => {
        started.push(type);
        if (envelope.outboxId === first.outboxId) {
          firstStarted();
          await firstHeld;
        }
        if (envelope.outboxId === preview.outboxId) previewDone();
        return 'complete' as const;
      },
    }),
  });
  try {
    await Promise.race([
      firstIsRunning,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('first OCR job never started')),
          8000,
        ),
      ),
    ]);
    // While the first job is held, the second OCR job must not start.
    await new Promise((done) => setTimeout(done, 1200));
    expect(started.filter((type) => type === 'document.ocr.v1').length).toBe(1);
    // The preview lane is independent and runs.
    await Promise.race([
      previewRan,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('preview job never ran on doc-convert')),
          8000,
        ),
      ),
    ]);
    releaseFirst();
    await new Promise((done) => setTimeout(done, 1500));
    expect(started.filter((type) => type === 'document.ocr.v1').length).toBe(2);
  } finally {
    releaseFirst();
    await consumer.close();
    await producer.close();
    await db.close();
  }
}, 30000);

test('the AI worker consumer never picks up doc-ocr or doc-convert jobs', async ({
  services,
}) => {
  const prefix = `${services.queuePrefix}:${randomBytes(4).toString('hex')}`;
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix,
  });
  const ocr = ocrJob();
  const preview = previewJob();
  await producer.enqueue(ocr, { queue: 'doc-ocr', timeoutMs: 2000 });
  await producer.enqueue(preview, { queue: 'doc-convert', timeoutMs: 2000 });
  const consumer = new QueueConsumer(
    { url: services.valkey.queueUrl, prefix },
    new JobExecutor(db),
  );
  const consumed: string[] = [];
  await consumer.start({
    resolve: (type: string) => ({
      strategy: 'short-transaction',
      handle: async () => {
        consumed.push(type);
      },
    }),
  });
  try {
    await new Promise((done) => setTimeout(done, 1500));
    expect(consumed).not.toContain('document.ocr.v1');
    expect(consumed).not.toContain('document.preview.v1');
    for (const [name, id] of [
      ['doc-ocr', ocr.outboxId],
      ['doc-convert', preview.outboxId],
    ] as const) {
      const queue = new Queue(name, {
        connection: { url: services.valkey.queueUrl, maxRetriesPerRequest: 1 },
        prefix,
      });
      try {
        const waiting = await queue.getJob(id);
        expect(waiting).toBeDefined();
        expect(await waiting?.getState()).toBe('waiting');
      } finally {
        await queue.close();
      }
    }
  } finally {
    await consumer.close();
    await producer.close();
    await db.close();
  }
}, 30000);
