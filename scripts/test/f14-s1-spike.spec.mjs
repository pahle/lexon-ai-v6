import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const json = (path) => JSON.parse(read(path));

test('EigenPal packages and required editor peers are pinned without telemetry or realtime collaboration', () => {
  const backend = json('backend/package.json');
  const frontend = json('frontend/package.json');
  assert.equal(backend.dependencies['@docx-editor.dev/core'], '2.43.0');
  assert.equal(backend.dependencies['@docx-editor.dev/editor-api'], '2.43.0');
  assert.equal(frontend.dependencies['@docx-editor.dev/core'], '2.43.0');
  assert.equal(frontend.dependencies['@docx-editor.dev/react'], '2.43.0');
  assert.equal(frontend.dependencies['@docx-editor.dev/pro'], '2.43.0');
  const lockfile = read('pnpm-lock.yaml');
  assert.doesNotMatch(lockfile, /@docx-editor\.dev\/telemetry/u);
  assert.doesNotMatch(
    read('backend/package.json'),
    /@docx-editor\.dev\/telemetry/u,
  );
  assert.doesNotMatch(
    read('frontend/package.json'),
    /@docx-editor\.dev\/telemetry/u,
  );
  assert.equal(backend.dependencies.yjs, undefined);
  assert.equal(
    frontend.dependencies.yjs,
    '13.6.33',
    'EigenPal Pro review/document-session imports yjs unconditionally even though realtime collaboration remains out of scope',
  );
  assert.doesNotMatch(lockfile, /^ {2}y-webrtc@/mu);
  assert.doesNotMatch(lockfile, /^ {2}\x27@hocuspocus\/provider@/mu);
  assert.doesNotMatch(
    read('pnpm-workspace.yaml'),
    /ignoreMissing:[\s\S]*?- yjs/u,
    'yjs is a pinned direct editor peer, not an ignored missing dependency',
  );
});

test('S1 report and machine-readable evidence are committed', () => {
  const report = read('docs/references/F14-s1-spike/README.md');
  assert.match(report, /PASS for the STOP \(a\) development spike/u);
  assert.match(report, /dedicated bounded Node worker-thread pool/u);
  assert.match(report, /EigenPal Pro Evaluation License/u);
  assert.match(report, /Existing Lexon preset templates/u);
  assert.match(report, /Browser review identity/u);
  assert.match(report, /Headless review decisions/u);
  assert.match(report, /resolveRevisionBatch/u);
  assert.match(report, /keys to the open document/u);
  assert.match(report, /canonical identities for every paragraph/u);
  assert.match(report, /rejected both selected handles/u);
  assert.match(report, /Browser review actions/u);
  assert.match(report, /Browser comment actions/u);
  assert.match(report, /Mutation capture difference/u);
  assert.match(report, /Single-half revision selection/u);
  assert.match(report, /Evidence hygiene/u);
  assert.match(report, /Worker-thread egress/u);
  assert.match(report, /Worker automation lane/u);
  const node = json('docs/references/F14-s1-spike/node-results.json');
  assert.equal(node.packageVersion, '2.43.0');
  assert.equal(node.attributionAuthor, 'Lexon AI (on behalf of Spike User)');
  assert.deepEqual(node.nodeNetworkAttempts, []);
  assert.equal(node.roundTrip.reopenedReview.comments[0].resolved, true);
  assert.equal(node.roundTrip.reopenedReview.comments[0].replies, 1);
  assert.ok(node.roundTrip.reopenedReview.revisions.length >= 2);
  assert.ok(
    node.roundTrip.reopenedReview.revisions.every(
      (revision) => revision.author === node.attributionAuthor,
    ),
  );
  assert.equal(node.presetRoundTrips.length, 3);
  assert.ok(
    node.presetRoundTrips.every((roundTrip) => roundTrip.savedBytes > 0),
  );
  assert.equal(node.automationDecision.listed, 2);
  assert.equal(node.automationDecision.reloadMatches, true);
  assert.equal(node.automationDecision.acceptedCount, 2);
  assert.equal(node.automationDecision.remaining, 0);
  assert.equal(node.automationDecision.acceptChanged, true);
  assert.ok(
    node.automationDecision.fingerprints.every(
      (fingerprint) =>
        fingerprint.startParagraphId.length > 0 &&
        fingerprint.endParagraphId.length > 0 &&
        fingerprint.address.partName === '/word/document.xml' &&
        fingerprint.address.id.length > 0,
    ),
  );
  assert.ok(node.automationDecision.savedBytes > 0);
  assert.deepEqual(
    node.presetRoundTrips.map(
      (roundTrip) => roundTrip.paragraphIdentityBackfilled,
    ),
    [true, true, true],
  );
  assert.equal(node.automationDecision.reject.resolvedCount, 2);
  assert.equal(node.automationDecision.reject.changed, true);
  assert.equal(node.automationDecision.reject.remaining, 0);
  assert.equal(node.automationDecision.reject.revisionElementsRemaining, 0);
  assert.equal(node.automationDecision.reject.insertedTextRemoved, true);
  assert.equal(node.automationDecision.reject.originalTextRestored, true);
  assert.ok(node.automationDecision.reject.savedBytes > 0);
  assert.ok(node.isolation.workerThread.savedBytes > 0);
  assert.deepEqual(node.isolation.workerThread.networkAttempts, []);
  assert.equal(node.isolation.workerThread.automation.listed, 2);
  assert.equal(node.isolation.workerThread.automation.operationOk, true);
  assert.equal(node.isolation.workerThread.automation.status, 'ok');
  assert.equal(node.isolation.workerThread.automation.resolvedCount, 2);
  assert.equal(node.isolation.workerThread.automation.skippedCount, 0);
  assert.equal(node.isolation.workerThread.automation.remaining, 0);
  assert.ok(node.isolation.workerThread.automation.savedBytes > 0);
  const browser = json('docs/references/F14-s1-spike/browser-results.json');
  assert.deepEqual(browser.outbound, []);
  assert.deepEqual(browser.failures, []);
  assert.deepEqual(browser.pageErrors, []);
  assert.ok(browser.trackedChanges.beforeReload.length >= 2);
  assert.deepEqual(
    browser.trackedChanges.afterReload,
    browser.trackedChanges.beforeReload,
  );
  assert.equal(browser.reviewActions.ready, true);
  assert.equal(browser.reviewActions.initialRevisionCount, 2);
  assert.equal(browser.reviewActions.acceptReturned, true);
  assert.equal(browser.reviewActions.afterAcceptCount, 1);
  assert.equal(browser.reviewActions.rejectReturned, true);
  assert.equal(browser.reviewActions.afterRejectCount, 0);
  assert.ok(browser.reviewActions.savedBytes > 0);
  assert.equal(browser.commentActions.initialCommentCount, 0);
  assert.equal(browser.commentActions.commentReturned, true);
  assert.equal(browser.commentActions.afterCommentCount, 1);
  assert.equal(browser.commentActions.replyReturned, true);
  assert.equal(browser.commentActions.replyCount, 1);
  assert.equal(browser.commentActions.resolveReturned, true);
  assert.equal(browser.commentActions.resolvedAfterResolve, true);
  assert.equal(browser.commentActions.reopenReturned, true);
  assert.equal(browser.commentActions.resolvedAfterReopen, false);
  assert.equal(browser.commentActions.removeReturned, true);
  assert.equal(browser.commentActions.afterRemoveCommentCount, 0);
  assert.equal(node.automationDecision.mutationCapture.preExistingCount, 2);
  assert.equal(node.automationDecision.mutationCapture.afterCount, 4);
  assert.equal(node.automationDecision.mutationCapture.differenceCount, 2);
  assert.equal(
    node.automationDecision.mutationCapture.preExistingInDifference,
    0,
  );
  assert.equal(node.automationDecision.mutationCapture.sameAuthor, true);
  assert.equal(
    node.automationDecision.mutationCapture.overlapRefusal.diagnostic,
    'edit.tracked-own-pending-change',
  );
  assert.equal(
    node.automationDecision.singleHalfSelection.selectedType,
    'Insert',
  );
  assert.equal(node.automationDecision.singleHalfSelection.resolvedCount, 1);
  assert.equal(node.automationDecision.singleHalfSelection.skippedCount, 0);
  assert.equal(node.automationDecision.singleHalfSelection.remaining, 1);
  assert.equal(node.roundTrip.reopenedReview.comments[0].contentVerified, true);
  const acceptance = read('docs/references/F14-acceptance.md');
  assert.match(acceptance, /Spike artifact hygiene/u);
  const stopA = acceptance.slice(
    acceptance.indexOf('## STOP (a)'),
    acceptance.indexOf('## STOP (b)'),
  );
  const tableStart = stopA.indexOf('| Requirement');
  assert.notEqual(tableStart, -1);
  const evidenceTable = stopA.slice(tableStart);
  for (const line of evidenceTable.split('\n')) {
    if (line.trim() !== '')
      assert.ok(
        line.startsWith('|'),
        `STOP (a) table is interrupted by non-table content: ${line}`,
      );
  }
  assert.equal(node.roundTrip.reopenedReview.comments[0].content, undefined);
  const evidenceText = `${read('docs/references/F14-s1-spike/node-results.json')}
${read('docs/references/F14-s1-spike/browser-results.json')}`;
  for (const forbidden of [
    'Confirm the disclosure scope.',
    'Check the signed order form.',
    'within 7 days',
    'within 30 days',
    'Confidential information',
    'Protected information',
    'Master Services Agreement',
    'Payment is due',
  ])
    assert.ok(
      !evidenceText.includes(forbidden),
      `spike artifact leaks fixture content: ${forbidden}`,
    );
});

test('S1 reproduction scripts stay in the repository', () => {
  for (const path of [
    'scripts/f14-s1-spike/run.mjs',
    'scripts/f14-s1-spike/run-browser-network.mjs',
    'backend/test/spikes/f14-s1/fixture.mjs',
    'backend/test/spikes/f14-s1/server-spike.mjs',
    'backend/test/spikes/f14-s1/export-browser-fixture.mjs',
    'backend/test/spikes/f14-s1/worker.mjs',
    'frontend/test/spikes/f14-s1-browser/main.js',
    'frontend/test/spikes/f14-s1-browser/fixture-bytes.js',
  ]) {
    assert.ok(read(path).length > 0, `${path} missing`);
  }
});
