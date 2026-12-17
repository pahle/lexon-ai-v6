import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import { readFile } from 'node:fs/promises';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { strFromU8, unzipSync } from 'fflate';
import { DocxEditor } from '@docx-editor.dev/editor-api';
import { createServerAutomationHost } from '@docx-editor.dev/core/automation';
import { readOoxmlPackage } from '@docx-editor.dev/core/store';
import { makeFeatureDocx } from './fixture.mjs';

const author = 'Lexon AI (on behalf of Spike User)';
const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function partStrings(bytes) {
  const parts = unzipSync(bytes);
  return Object.fromEntries(
    Object.entries(parts).map(([name, data]) => [name, strFromU8(data)]),
  );
}

function readRevisionAddresses(bytes) {
  const opened = readOoxmlPackage(bytes);
  assert.equal(opened.ok, true, opened.ok ? '' : opened.reason);
  const partName = '/word/document.xml';
  const part = opened.package.parts.get(partName);
  assert.ok(part, 'main document part missing for revision addressing');
  const revisions = [];
  const walk = (node) => {
    if (!node || node.kind === 'textValue') return;
    if (node.localName === 'ins' || node.localName === 'del') {
      const attribute = (name) =>
        node.attributes.find(
          (candidate) =>
            candidate.namespaceUri ===
              'http://schemas.openxmlformats.org/wordprocessingml/2006/main' &&
            candidate.localName === name,
        )?.value;
      revisions.push({
        partName,
        kind: node.localName === 'ins' ? 'Insert' : 'Delete',
        id: attribute('id'),
        author: attribute('author'),
        date: attribute('date'),
      });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(part.root);
  return revisions;
}

function assertRoundTripParts(bytes) {
  const parts = partStrings(bytes);
  for (const part of [
    'word/document.xml',
    'word/styles.xml',
    'word/numbering.xml',
    'word/header1.xml',
    'word/footer1.xml',
  ])
    assert.ok(parts[part], `${part} missing after round-trip`);
  const document = parts['word/document.xml'];
  assert.match(document, /<w:tbl[\s>]/u, 'table lost');
  assert.match(document, /<w:numPr[\s>]/u, 'numbering reference lost');
  assert.match(
    document,
    /w:pStyle w:val="Heading1"/u,
    'heading style reference lost',
  );
  assert.match(document, /headerReference/u, 'header reference lost');
  assert.match(document, /footerReference/u, 'footer reference lost');
  assert.ok(
    parts['word/numbering.xml'].includes('w:numId="1"'),
    'numbering definition lost',
  );
  assert.ok(
    parts['word/styles.xml'].includes('w:styleId="Heading1"'),
    'Heading1 style lost',
  );
  assert.ok(
    parts['word/header1.xml'].includes('Lexon fixture header'),
    'header text lost',
  );
  assert.ok(
    parts['word/footer1.xml'].includes('Lexon fixture footer'),
    'footer text lost',
  );
  return parts;
}

function revisionAttrs(xml, tag) {
  const match = xml.match(
    new RegExp(`<w:${tag}[^>]*w:author="([^"]+)"[^>]*w:date="([^"]+)"`, 'u'),
  );
  return match ? { author: match[1], date: match[2] } : null;
}

async function applyAndInspect() {
  const input = makeFeatureDocx();
  const baselineRuntime = await DocxEditor.createServer(input, { author });
  let baseline;
  try {
    baseline = await baselineRuntime.save();
  } finally {
    baselineRuntime.dispose();
  }
  assertRoundTripParts(baseline);

  const runtime = await DocxEditor.createServer(input, { author });
  let saved;
  try {
    await runtime.run(async (context) => {
      const matches = context.document.body.search('within 7 days', {
        matchCase: true,
      });
      matches.load('items');
      await context.sync();
      assert.equal(matches.items.length, 1, 'expected one replacement anchor');
      context.document.changeTrackingMode = 'TrackMineOnly';
      matches.items[0].insertText('within 30 days', 'Replace');
      await context.sync();

      const commentMatches = context.document.body.search(
        'Confidential information',
        { matchCase: true },
      );
      commentMatches.load('items');
      await context.sync();
      assert.equal(
        commentMatches.items.length,
        1,
        'expected one comment anchor',
      );
      const comment = commentMatches.items[0].insertComment(
        'Confirm the disclosure scope.',
      );
      await context.sync();
      comment.reply('Check the signed order form.');
      await context.sync();
      comment.resolved = true;
      await context.sync();
    });
    saved = await runtime.save();
  } finally {
    runtime.dispose();
  }

  const parts = assertRoundTripParts(saved);
  const document = parts['word/document.xml'];
  const ins = revisionAttrs(document, 'ins');
  const del = revisionAttrs(document, 'del');
  assert.ok(ins, 'w:ins missing');
  assert.ok(del, 'w:del missing');
  assert.equal(ins.author, author);
  assert.equal(del.author, author);
  assert.match(ins.date, isoDate);
  assert.match(del.date, isoDate);
  assert.ok(
    document.includes('<w:delText>within 7 days</w:delText>'),
    'deleted text missing',
  );
  assert.ok(
    document.includes('<w:t>within 30 days</w:t>'),
    'inserted text missing',
  );
  assert.match(document, /<w:commentRangeStart/u);
  assert.match(document, /<w:commentRangeEnd/u);
  assert.match(document, /<w:commentReference/u);

  const comments = parts['word/comments.xml'];
  assert.ok(comments, 'word/comments.xml missing');
  assert.ok(
    comments.includes('Confirm the disclosure scope.'),
    'comment body missing',
  );
  assert.ok(
    comments.includes('Check the signed order form.'),
    'reply body missing',
  );
  assert.ok(
    comments.includes(`w:author="${author}"`),
    'comment author missing',
  );
  assert.ok(
    isoDate.test(comments.match(/w:date="([^"]+)"/u)?.[1] ?? ''),
    'comment date is not ISO UTC',
  );
  const commentsExtended = parts['word/commentsExtended.xml'];
  assert.ok(commentsExtended, 'word/commentsExtended.xml missing');
  assert.ok(
    commentsExtended.includes('w15:done="1"'),
    'resolved state missing',
  );
  assert.ok(
    commentsExtended.includes('w15:paraIdParent='),
    'reply parent link missing',
  );

  const reopened = await DocxEditor.createServer(saved, { author });
  try {
    const review = await reopened.run(async (context) => {
      context.document.revisions.load('items');
      context.document.comments.load('items');
      await context.sync();
      for (const revision of context.document.revisions.items)
        revision.load(['author', 'date', 'type']);
      for (const comment of context.document.comments.items) {
        comment.load(['authorName', 'creationDate', 'content', 'resolved']);
        comment.replies.load('items');
      }
      await context.sync();
      return {
        revisions: context.document.revisions.items.map((revision) => ({
          author: revision.author,
          date: revision.date?.toISOString() ?? null,
          type: revision.type,
        })),
        comments: context.document.comments.items.map((comment) => {
          assert.equal(
            comment.content,
            'Confirm the disclosure scope.',
            'reopened comment body mismatch',
          );
          return {
            author: comment.authorName,
            contentVerified: true,
            resolved: comment.resolved,
            replies: comment.replies.items.length,
          };
        }),
      };
    });
    assert.ok(
      review.revisions.length >= 2,
      'reopened revision list incomplete',
    );
    assert.ok(
      review.revisions.every((revision) => revision.author === author),
      'reopened revision author mismatch',
    );
    assert.ok(
      review.revisions.every(
        (revision) => revision.date && isoDate.test(revision.date),
      ),
      'reopened revision date mismatch',
    );
    assert.equal(review.comments[0]?.author, author);
    assert.equal(review.comments[0]?.resolved, true);
    return { savedBytes: saved.length, reopenedReview: review };
  } finally {
    reopened.dispose();
  }
}

function startLagMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  let maxLagMs = 0;
  let expected = performance.now() + 10;
  const timer = setInterval(() => {
    const now = performance.now();
    maxLagMs = Math.max(maxLagMs, Math.max(0, now - expected - 10));
    expected = now + 10;
  }, 10);
  timer.unref();
  return () => {
    clearInterval(timer);
    histogram.disable();
    return {
      timerLagMs: Number(maxLagMs.toFixed(2)),
      eventLoopDelayMaxMs: Number((histogram.max / 1e6).toFixed(2)),
      eventLoopDelayP99Ms: Number((histogram.percentile(99) / 1e6).toFixed(2)),
    };
  };
}

async function measureDirect(bytes) {
  const stop = startLagMonitor();
  const started = performance.now();
  const runtime = await DocxEditor.createServer(bytes, { author });
  try {
    await runtime.run(async (context) => {
      context.document.body.load('text');
      await context.sync();
    });
    await runtime.save();
  } finally {
    runtime.dispose();
  }
  const lag = stop();
  return {
    durationMs: Number((performance.now() - started).toFixed(2)),
    ...lag,
  };
}

async function measureWorker(bytes) {
  const stop = startLagMonitor();
  const started = performance.now();
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { bytes, author },
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`worker exited ${code}`));
    });
  });
  if (!result.ok) throw new Error(result.error);
  assert.deepEqual(
    result.networkAttempts,
    [],
    'worker-thread network egress detected',
  );
  return {
    durationMs: Number((performance.now() - started).toFixed(2)),
    ...stop(),
    savedBytes: result.saved.length,
    networkAttempts: result.networkAttempts,
    automation: result.automation,
  };
}

async function verifyNodeNetwork() {
  const attempts = [];
  const original = {
    fetch: globalThis.fetch,
    httpRequest: http.request,
    httpsRequest: https.request,
    netConnect: net.connect,
    tlsConnect: tls.connect,
    dnsLookup: dns.lookup,
  };
  const deny = (kind) => (target) => {
    attempts.push(`${kind}:${String(target?.href ?? target ?? 'unknown')}`);
    throw new Error(`network disabled by spike: ${kind}`);
  };
  globalThis.fetch = deny('fetch');
  http.request = deny('http.request');
  https.request = deny('https.request');
  net.connect = deny('net.connect');
  tls.connect = deny('tls.connect');
  dns.lookup = deny('dns.lookup');
  try {
    const runtime = await DocxEditor.createServer(makeFeatureDocx(), {
      author,
    });
    try {
      await runtime.run(async (context) => {
        context.document.body.load('text');
        await context.sync();
      });
      await runtime.save();
    } finally {
      runtime.dispose();
    }
  } finally {
    globalThis.fetch = original.fetch;
    http.request = original.httpRequest;
    https.request = original.httpsRequest;
    net.connect = original.netConnect;
    tls.connect = original.tlsConnect;
    dns.lookup = original.dnsLookup;
  }
  assert.deepEqual(attempts, []);
  return attempts;
}

async function verifyPresetRoundTrips() {
  const results = [];
  for (const file of [
    'nda-template.docx',
    'perjanjian-jasa-template.docx',
    'surat-kuasa-template.docx',
  ]) {
    const input = await readFile(
      new URL(`../../../assets/presets/${file}`, import.meta.url),
    );
    const runtime = await DocxEditor.createServer(input, { author });
    let saved;
    try {
      saved = await runtime.save();
    } finally {
      runtime.dispose();
    }
    const before = unzipSync(input);
    const after = unzipSync(saved);
    assert.deepEqual(
      Object.keys(before).filter((part) => !(part in after)),
      [],
      `${file} lost package parts`,
    );
    const inputDocument = strFromU8(before['word/document.xml']);
    const savedDocument = strFromU8(after['word/document.xml']);
    assert.match(
      savedDocument,
      /<w:document[\s>]/u,
      `${file} did not save a document part`,
    );
    const countParagraphIds = (xml) =>
      xml.match(/w14:paraId="[^"]+"/gu)?.length ?? 0;
    const inputParagraphIds = countParagraphIds(inputDocument);
    const savedParagraphIds = countParagraphIds(savedDocument);
    assert.ok(
      savedParagraphIds > 0,
      `${file} did not gain canonical w14 paragraph identities on save`,
    );
    results.push({
      file,
      inputBytes: input.length,
      savedBytes: saved.length,
      inputParts: Object.keys(before).length,
      savedParts: Object.keys(after).length,
      inputParagraphIds,
      savedParagraphIds,
      paragraphIdentityBackfilled:
        inputParagraphIds === 0 && savedParagraphIds > 0,
    });
  }
  return results;
}

async function applyTrackedReplacement(input, searchText, replacementText) {
  const runtime = await DocxEditor.createServer(input, { author });
  try {
    await runtime.run(async (context) => {
      const matches = context.document.body.search(searchText, {
        matchCase: true,
      });
      matches.load('items');
      await context.sync();
      assert.equal(matches.items.length, 1, 'expected one capture anchor');
      context.document.changeTrackingMode = 'TrackMineOnly';
      matches.items[0].insertText(replacementText, 'Replace');
      await context.sync();
    });
    return await runtime.save();
  } finally {
    runtime.dispose();
  }
}

async function verifyMutationCapture() {
  const preExisting = await applyTrackedReplacement(
    makeFeatureDocx(),
    'within 7 days',
    'within 14 days',
  );
  const before = readRevisionAddresses(preExisting);
  let overlapRefusal = null;
  try {
    await applyTrackedReplacement(
      preExisting,
      'within 14 days',
      'within 30 days',
    );
  } catch (error) {
    overlapRefusal = {
      code: error?.code ?? null,
      diagnostic: error?.debugInfo?.innerError?.code ?? null,
    };
  }
  assert.equal(overlapRefusal?.code, 'NotImplemented');
  assert.equal(overlapRefusal?.diagnostic, 'edit.tracked-own-pending-change');
  const afterBytes = await applyTrackedReplacement(
    preExisting,
    'Confidential information',
    'Protected information',
  );
  const after = readRevisionAddresses(afterBytes);
  const key = (revision) =>
    [
      revision.partName,
      revision.kind,
      revision.id,
      revision.author,
      revision.date,
    ].join('\u0000');
  const beforeKeys = new Set(before.map(key));
  const difference = after.filter((revision) => !beforeKeys.has(key(revision)));
  assert.equal(before.length, 2, 'pre-existing revision pair missing');
  assert.equal(after.length, 4, 'second mutation did not add a pair');
  assert.equal(difference.length, 2, 'capture difference is not exact');
  assert.ok(
    before.every((revision) => revision.author === author) &&
      difference.every((revision) => revision.author === author),
    'capture scenario must use the same author before and after',
  );
  const beforeIds = new Set(before.map((revision) => revision.id));
  const differenceIds = difference.map((revision) => revision.id);
  assert.ok(
    differenceIds.every((id) => !beforeIds.has(id)) &&
      new Set(differenceIds).size === differenceIds.length,
    'new mutation revision identifiers are not distinct',
  );
  return {
    preExistingCount: before.length,
    afterCount: after.length,
    differenceCount: difference.length,
    preExistingInDifference: difference.filter((revision) =>
      beforeKeys.has(key(revision)),
    ).length,
    sameAuthor: true,
    distinctNewIds: true,
    overlapRefusal,
  };
}

async function verifyAutomationDecision(input) {
  const editing = await DocxEditor.createServer(input, { author });
  let edited;
  try {
    await editing.run(async (context) => {
      const matches = context.document.body.search('within 7 days', {
        matchCase: true,
      });
      matches.load('items');
      await context.sync();
      context.document.changeTrackingMode = 'TrackMineOnly';
      matches.items[0].insertText('within 30 days', 'Replace');
      await context.sync();
    });
    edited = await editing.save();
  } finally {
    editing.dispose();
  }

  const openHost = (bytes) => {
    const opened = createServerAutomationHost(bytes);
    assert.equal(opened.ok, true, opened.ok ? '' : opened.reason);
    return opened.host;
  };
  const readState = (host) => {
    const document = host.execute({ operations: [{ op: 'getDocument' }] })
      .results[0].value.handle;
    const body = host.execute({
      operations: [{ op: 'getBody', document }],
    }).results[0].value.handle;
    const revisions = host.execute({
      operations: [{ op: 'getRevisions', body }],
    }).results[0].value.handles;
    const reads = host.execute({
      operations: revisions.flatMap((revision) => [
        { op: 'getRevisionType', revision },
        { op: 'getRevisionAuthor', revision },
        { op: 'getRevisionDate', revision },
        { op: 'getRevisionRange', revision },
      ]),
    });
    assert.equal(reads.ok, true, 'automation revision reads failed');
    const fingerprints = revisions.map((revision, index) => {
      const base = index * 4;
      const span = reads.results[base + 3].value.span;
      const paragraphIds = host.execute({
        operations: [
          { op: 'getParagraphId', paragraph: span.start.paragraph },
          { op: 'getParagraphId', paragraph: span.end.paragraph },
        ],
      });
      assert.equal(paragraphIds.ok, true, 'paragraph identity read failed');
      return {
        type: reads.results[base].value.text,
        author: reads.results[base + 1].value.text,
        date: reads.results[base + 2].value.text,
        startParagraphId: paragraphIds.results[0].value.text,
        startOffset: span.start.offset,
        endParagraphId: paragraphIds.results[1].value.text,
        endOffset: span.end.offset,
      };
    });
    return { body, revisions, fingerprints };
  };

  const initialHost = openHost(edited);
  let reloadedHost;
  try {
    const initialSave = initialHost.save();
    assert.equal(initialSave.ok, true, 'automation pre-reload save failed');
    const initial = readState(initialHost);
    reloadedHost = openHost(initialSave.bytes);
    const reloaded = readState(reloadedHost);
    assert.equal(initial.fingerprints.length, 2, 'revision count mismatch');
    const initialAddresses = readRevisionAddresses(edited);
    const reloadedAddresses = readRevisionAddresses(initialSave.bytes);
    assert.deepEqual(
      reloadedAddresses,
      initialAddresses,
      'public revision addresses changed across save/reload',
    );
    const withAddresses = (state, addresses) =>
      state.fingerprints.map((fingerprint, index) => {
        const address = addresses[index];
        assert.equal(
          address?.kind,
          fingerprint.type,
          'revision address order does not match automation order',
        );
        assert.equal(address?.author, fingerprint.author);
        assert.equal(address?.date, fingerprint.date);
        return { ...fingerprint, address };
      });
    const initialFingerprints = withAddresses(initial, initialAddresses);
    const reloadedFingerprints = withAddresses(reloaded, reloadedAddresses);
    assert.deepEqual(
      reloadedFingerprints,
      initialFingerprints,
      'structural revision fingerprint changed across save/reload',
    );
    const decision = reloadedHost.execute({
      operations: [
        {
          op: 'resolveRevisionBatch',
          body: reloaded.body,
          action: 'accept',
          revisions: reloaded.revisions,
        },
      ],
    });
    assert.equal(decision.ok, true, 'atomic revision-pair accept failed');
    const decisionResult = decision.results[0];
    assert.equal(decisionResult.status, 'ok', 'revision batch was refused');
    assert.equal(decisionResult.value.kind, 'revisionBatch');
    assert.equal(
      decisionResult.value.result.skipped.length,
      0,
      'revision batch skipped a selected change',
    );
    const remaining = reloadedHost.execute({
      operations: [{ op: 'getRevisions', body: reloaded.body }],
    }).results[0].value.handles.length;
    const saved = reloadedHost.save();
    assert.equal(saved.ok, true, 'automation decision save failed');

    const rejectHost = openHost(edited);
    let reject;
    try {
      const rejectState = readState(rejectHost);
      assert.equal(
        rejectState.fingerprints.length,
        2,
        'reject fixture revision count mismatch',
      );
      const rejectDecision = rejectHost.execute({
        operations: [
          {
            op: 'resolveRevisionBatch',
            body: rejectState.body,
            action: 'reject',
            revisions: rejectState.revisions,
          },
        ],
      });
      assert.equal(
        rejectDecision.ok,
        true,
        'atomic revision-pair reject failed',
      );
      const rejectResult = rejectDecision.results[0];
      assert.equal(
        rejectResult.status,
        'ok',
        'revision reject batch was refused',
      );
      assert.equal(rejectResult.value.kind, 'revisionBatch');
      assert.equal(
        rejectResult.value.result.skipped.length,
        0,
        'revision reject batch skipped a selected change',
      );
      const rejectRemaining = rejectHost.execute({
        operations: [{ op: 'getRevisions', body: rejectState.body }],
      }).results[0].value.handles.length;
      const rejectSaved = rejectHost.save();
      assert.equal(rejectSaved.ok, true, 'automation reject save failed');
      const rejectDocument = partStrings(rejectSaved.bytes)[
        'word/document.xml'
      ];
      const revisionElementsRemaining =
        rejectDocument.match(/<w:(?:ins|del)[\s>]/gu)?.length ?? 0;
      const insertedTextRemoved = !rejectDocument.includes('within 30 days');
      const originalTextRestored = rejectDocument.includes('within 7 days');
      assert.equal(revisionElementsRemaining, 0, 'reject left revision markup');
      assert.equal(insertedTextRemoved, true, 'reject retained inserted text');
      assert.equal(originalTextRestored, true, 'reject lost original text');
      reject = {
        resolvedCount: rejectResult.value.result.resolved.length,
        changed: rejectDecision.changed,
        remaining: rejectRemaining,
        revisionElementsRemaining,
        insertedTextRemoved,
        originalTextRestored,
        savedBytes: rejectSaved.bytes.length,
      };
    } finally {
      rejectHost.dispose();
    }

    const singleHost = openHost(edited);
    let singleHalfSelection;
    try {
      const singleState = readState(singleHost);
      const selectedIndex = singleState.fingerprints.findIndex(
        (fingerprint) => fingerprint.type === 'Insert',
      );
      assert.notEqual(selectedIndex, -1, 'insert revision missing');
      const singleDecision = singleHost.execute({
        operations: [
          {
            op: 'resolveRevisionBatch',
            body: singleState.body,
            action: 'accept',
            revisions: [singleState.revisions[selectedIndex]],
          },
        ],
      });
      const singleResult = singleDecision.results[0];
      const singleRemaining = singleHost.execute({
        operations: [{ op: 'getRevisions', body: singleState.body }],
      }).results[0].value.handles.length;
      const singleSaved = singleHost.save();
      singleHalfSelection = {
        selectedType: singleState.fingerprints[selectedIndex].type,
        operationOk: singleDecision.ok,
        status: singleResult.status,
        changed: singleDecision.changed,
        resolvedCount: singleResult.value?.result?.resolved.length ?? null,
        skippedCount: singleResult.value?.result?.skipped.length ?? null,
        skipReasons:
          singleResult.value?.result?.skipped.map((skip) => ({
            reason: skip.reason,
            detail: skip.detail ?? null,
          })) ?? [],
        remaining: singleRemaining,
        savedBytes: singleSaved.ok ? singleSaved.bytes.length : null,
      };
    } finally {
      singleHost.dispose();
    }

    return {
      listed: initial.fingerprints.length,
      fingerprints: initialFingerprints,
      reloadMatches: true,
      acceptedCount: decisionResult.value.result.resolved.length,
      acceptChanged: decision.changed,
      remaining,
      savedBytes: saved.bytes.length,
      reject,
      singleHalfSelection,
    };
  } finally {
    initialHost.dispose();
    reloadedHost?.dispose();
  }
}

const editResult = await applyAndInspect();
const automationDecision = await verifyAutomationDecision(makeFeatureDocx());
automationDecision.mutationCapture = await verifyMutationCapture();
const presetRoundTrips = await verifyPresetRoundTrips();
const networkAttempts = await verifyNodeNetwork();
const spikeParagraphs = Number(process.env.F14_SPIKE_PARAGRAPHS ?? 8000);
const large = makeFeatureDocx({ paragraphCount: spikeParagraphs });
const direct = await measureDirect(large);
const worker = await measureWorker(large);
const result = {
  packageVersion: '2.43.0',
  attributionAuthor: author,
  roundTrip: editResult,
  presetRoundTrips,
  automationDecision,
  nodeNetworkAttempts: networkAttempts,
  isolation: {
    paragraphCount: spikeParagraphs,
    direct,
    workerThread: worker,
  },
};
console.log(JSON.stringify(result, null, 2));
