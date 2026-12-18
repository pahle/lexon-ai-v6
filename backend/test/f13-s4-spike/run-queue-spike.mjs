import fs from 'node:fs';
import path from 'node:path';
import { Queue, Worker, DelayedError } from 'bullmq';
import { Redis } from 'ioredis';

const url = process.env.F13_VALKEY_URL ?? 'redis://127.0.0.1:6379';
const root = process.cwd().endsWith('backend')
  ? path.dirname(process.cwd())
  : process.cwd();
const outDir = path.join(root, 'docs/references/F13-s4-spike');
const runId = `f13s4-${Date.now()}`;
const connection = { url, maxRetriesPerRequest: null };
const prefix = runId;
const orgSlots = 2;
const permitTtlMs = 5000;
const redis = new Redis(url, { maxRetriesPerRequest: null });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();
const startedAt = now();
const events = [];
let activeBatch = 0;
let maxActiveBatch = 0;
const activeByOrg = new Map();
const maxActiveByOrg = new Map();
const inFlight = new Map();

function mark(job, type) {
  events.push({
    tMs: Math.round((now() - startedAt) * 100) / 100,
    type,
    queue: job.queueName,
    org: job.data.org,
    id: job.id,
  });
}
function incOrg(org) {
  const n = (activeByOrg.get(org) ?? 0) + 1;
  activeByOrg.set(org, n);
  maxActiveByOrg.set(org, Math.max(maxActiveByOrg.get(org) ?? 0, n));
}
function decOrg(org) {
  activeByOrg.set(org, (activeByOrg.get(org) ?? 1) - 1);
}
async function acquirePermit(org, owner) {
  for (let slot = 1; slot <= orgSlots; slot += 1) {
    const key = `${runId}:permit:${org}:${slot}`;
    if (await redis.set(key, owner, 'PX', permitTtlMs, 'NX')) return key;
  }
  return null;
}

const batchWorker = new Worker(
  'ai-batch',
  async (job, token) => {
    const key = await acquirePermit(job.data.org, job.id);
    if (!key) {
      mark(job, 'batch-delayed-no-org-permit');
      await job.moveToDelayed(Date.now() + 35, token);
      throw new DelayedError();
    }
    try {
      activeBatch += 1;
      maxActiveBatch = Math.max(maxActiveBatch, activeBatch);
      incOrg(job.data.org);
      inFlight.set(job.id, now());
      mark(job, 'batch-start');
      await sleep(150);
      mark(job, 'batch-finish');
    } finally {
      activeBatch -= 1;
      decOrg(job.data.org);
      inFlight.delete(job.id);
      await redis.del(key);
    }
  },
  { connection, prefix, concurrency: 8, autorun: true },
);

const interactiveLatencies = [];
const interactiveWorker = new Worker(
  'ai-interactive',
  async (job) => {
    interactiveLatencies.push(now() - job.data.enqueuedAt);
    mark(job, 'interactive-start');
    await sleep(25);
    mark(job, 'interactive-finish');
  },
  { connection, prefix, concurrency: 4, autorun: true },
);

const batchQueue = new Queue('ai-batch', { connection, prefix });
const interactiveQueue = new Queue('ai-interactive', { connection, prefix });
const jobsA = [];
const jobsB = [];
for (let i = 0; i < 50; i += 1) {
  jobsA.push({
    name: 'review-document-unit',
    data: { org: 'org-a', unit: i },
    opts: { jobId: `a-${i}`, priority: 8 },
  });
  jobsB.push({
    name: 'review-document-unit',
    data: { org: 'org-b', unit: i },
    opts: { jobId: `b-${i}`, priority: 8 },
  });
}
await batchQueue.addBulk([...jobsA, ...jobsB]);
await sleep(500);
for (let i = 0; i < 8; i += 1) {
  await interactiveQueue.add(
    'chat-turn',
    { enqueuedAt: now(), i },
    { jobId: `chat-${i}` },
  );
  await sleep(40);
}

const deadline = Date.now() + 30000;
while (
  (await batchQueue.getCompletedCount()) < 100 ||
  (await interactiveQueue.getCompletedCount()) < 8
) {
  if (Date.now() > deadline) throw new Error('queue spike timeout');
  await sleep(100);
}
interactiveLatencies.sort((a, b) => a - b);
const q = (p) =>
  interactiveLatencies[
    Math.min(
      interactiveLatencies.length - 1,
      Math.floor(interactiveLatencies.length * p),
    )
  ];
const delayedCount = events.filter(
  (event) => event.type === 'batch-delayed-no-org-permit',
).length;
const metrics = {
  batchJobs: 100,
  batchJobsPerOrg: 50,
  interactiveJobs: 8,
  configuredOrgSlots: orgSlots,
  batchWorkerConcurrency: 8,
  interactiveWorkerConcurrency: 4,
  maxActiveBatch,
  maxActiveBatchByOrg: Object.fromEntries(maxActiveByOrg),
  noPermitDelays: delayedCount,
  interactiveEnqueueToStartMs: {
    p50: Math.round(q(0.5) * 100) / 100,
    p95: Math.round(q(0.95) * 100) / 100,
    max: Math.round(interactiveLatencies.at(-1) * 100) / 100,
  },
  eventSample: events.slice(0, 20),
  eventCount: events.length,
};
const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  packages: {
    bullmq: JSON.parse(
      fs.readFileSync(
        path.join(root, 'backend/node_modules/bullmq/package.json'),
        'utf8',
      ),
    ).version,
    ioredis: JSON.parse(
      fs.readFileSync(
        path.join(root, 'backend/node_modules/ioredis/package.json'),
        'utf8',
      ),
    ).version,
  },
  scenario:
    'Two organizations each enqueue 50 long-running per-document batch units (priority 8) into ai-batch; after saturation, 8 short interactive chat probes enter, staggered 40 ms apart to avoid measuring self-queueing, the separate ai-interactive queue. A Valkey NX/PX two-slot permit limits each organization inside the batch worker.',
  metrics,
  thresholds: {
    maxActiveBatchByOrgAtMost: orgSlots,
    interactiveP95EnqueueToStartMsAtMost: 100,
    interactiveJobsCompleted: 8,
  },
  pass:
    Object.values(metrics.maxActiveBatchByOrg).every((n) => n <= orgSlots) &&
    metrics.interactiveEnqueueToStartMs.p95 <= 100 &&
    (await interactiveQueue.getCompletedCount()) === 8,
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'queue-fairness-metrics.json'),
  `${JSON.stringify(result, null, 2)}\n`,
);
console.log(JSON.stringify({ pass: result.pass, metrics }, null, 2));
await batchWorker.close();
await interactiveWorker.close();
await batchQueue.close();
await interactiveQueue.close();
await redis.quit();
if (!result.pass) process.exitCode = 1;
