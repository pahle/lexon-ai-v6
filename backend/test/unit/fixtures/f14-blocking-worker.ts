import { parentPort } from 'node:worker_threads';

parentPort?.on('message', (job) => {
  if (job.operation === 'crash') process.exit(2);
  if (job.operation === 'block') return;
  if (job.operation === 'exitAfterEcho') {
    parentPort?.postMessage({
      jobId: job.jobId,
      ok: true,
      result: { echoed: true },
    });
    setImmediate(() => process.exit(2));
    return;
  }
  if (job.operation === 'contentError') {
    parentPort?.postMessage({
      jobId: job.jobId,
      ok: false,
      error: 'secret document text must never escape',
    });
    return;
  }
  parentPort?.postMessage({
    jobId: job.jobId,
    ok: true,
    result: { echoed: true },
  });
});
