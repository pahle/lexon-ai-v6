import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL(
    '../../backend/test/e2e/retrieval-citations.spec.ts',
    import.meta.url,
  ),
  'utf8',
);

test('retrieval readiness timeouts attach pipeline diagnostics', () => {
  assert.match(source, /attachRetrievalDiagnostics/u);
  assert.match(source, /retrieval-readiness-diagnostics/u);
  for (const required of [
    'documentStatuses',
    'queueStates',
    'workerHeartbeats',
    'documentProcessJobId',
    'documentOcrJobId',
    'documentPreviewJobId',
    '/run/lexon/health/status.json',
  ])
    assert.ok(source.includes(required), `missing ${required}`);
  const waitForStatus = source.slice(
    source.indexOf('async function waitForStatus'),
    source.indexOf('type WireDocument'),
  );
  assert.match(waitForStatus, /catch/u);
  assert.match(waitForStatus, /attachRetrievalDiagnostics\(testInfo/u);
});
