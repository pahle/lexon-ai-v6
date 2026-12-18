// F7 task 7 — document queue composition. The `document` queue carries only
// document.process.v1: the producer rejects mismatched type/queue pairs at
// enqueue, the document-worker consumer is the only consumer that picks the
// queue up, and the AI worker never touches it. RED before the type/queue
// matrix, the consumer worker-set, and the document registry exist.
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

function documentJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'document.process.v1',
    ctx: { orgId: randomUUID(), userId: randomUUID() },
    payload: { documentVersionId: randomUUID() },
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

function tabularExportJob(): JobEnvelope {
  return {
    outboxId: randomUUID(),
    type: 'tabular.export.v1',
    ctx: { orgId: randomUUID(), userId: randomUUID() },
    payload: { reviewId: randomUUID(), exportId: randomUUID() },
  };
}

test('document.process.v1 is accepted on document and refused on AI queues', async ({
  services,
}) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(documentJob(), {
        queue: 'document',
        timeoutMs: 2000,
      }),
    ).resolves.toBeUndefined();
    await expect(
      producer.enqueue(documentJob(), {
        queue: 'ai-interactive',
        timeoutMs: 2000,
      }),
    ).rejects.toThrow('Invalid enqueue options');
    await expect(
      producer.enqueue(documentJob(), {
        queue: 'ai-batch',
        timeoutMs: 2000,
      }),
    ).rejects.toThrow('Invalid enqueue options');
  } finally {
    await producer.close();
  }
});

test('tabular.export.v1 is accepted only on the document queue', async ({
  services,
}) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(tabularExportJob(), {
        queue: 'document',
        timeoutMs: 2000,
      }),
    ).resolves.toBeUndefined();
    for (const queue of [
      'ai-interactive',
      'ai-batch',
      'doc-ocr',
      'doc-convert',
    ] as const)
      await expect(
        producer.enqueue(tabularExportJob(), { queue, timeoutMs: 2000 }),
      ).rejects.toThrow('Invalid enqueue options');
  } finally {
    await producer.close();
  }
});

test('AI job types are refused on the document queue', async ({ services }) => {
  const producer = new QueueProducer({
    url: services.valkey.queueUrl,
    prefix: services.queuePrefix,
  });
  try {
    await expect(
      producer.enqueue(noopJob(), { queue: 'document', timeoutMs: 2000 }),
    ).rejects.toThrow('Invalid enqueue options');
    // The same type on its own queue still enqueues — the matrix constrains
    // the pair, never the type alone.
    await expect(
      producer.enqueue(noopJob(), { queue: 'ai-interactive', timeoutMs: 2000 }),
    ).resolves.toBeUndefined();
  } finally {
    await producer.close();
  }
});

test('the AI worker consumer never picks up the document queue', async ({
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
  const job = documentJob();
  await producer.enqueue(job, { queue: 'document', timeoutMs: 2000 });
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
    // Give the consumer ample opportunity to misconsume. Jobs on the AI
    // queues from earlier tests may legitimately process — the assertion is
    // strictly that no document job is ever picked up.
    await new Promise((done) => setTimeout(done, 1500));
    expect(consumed).not.toContain('document.process.v1');
    const queue = new Queue('document', {
      connection: { url: services.valkey.queueUrl, maxRetriesPerRequest: 1 },
      prefix,
    });
    try {
      // The specific job must still be waiting — earlier tests in this file
      // share the queue prefix, so count assertions would be pollution-prone.
      const waiting = await queue.getJob(job.outboxId);
      expect(waiting).toBeDefined();
      expect(await waiting?.getState()).toBe('waiting');
    } finally {
      await queue.close();
    }
  } finally {
    await consumer.close();
    await producer.close();
    await db.close();
  }
});

test('the document-worker consumer picks up the document queue', async ({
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
  const job = documentJob();
  await producer.enqueue(job, { queue: 'document', timeoutMs: 2000 });
  const consumer = new QueueConsumer(
    { url: services.valkey.queueUrl, prefix },
    new JobExecutor(db),
    {},
    undefined,
    { queues: ['document'] },
  );
  let signal!: (type: string) => void;
  const done = new Promise<string>((resolve) => {
    signal = resolve;
  });
  await consumer.start({
    resolve: (type: string) => ({
      strategy: 'short-transaction',
      handle: async () => {
        signal(type);
      },
    }),
  });
  try {
    const type = await Promise.race([
      done,
      new Promise<string>((_, reject) =>
        setTimeout(
          () => reject(new Error('document job never consumed')),
          8000,
        ),
      ),
    ]);
    expect(type).toBe('document.process.v1');
  } finally {
    await consumer.close();
    await producer.close();
    await db.close();
  }
});
