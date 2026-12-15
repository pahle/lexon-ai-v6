import assert from 'node:assert/strict';
import { parentPort, workerData } from 'node:worker_threads';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';

const networkAttempts = [];
const original = {
  fetch: globalThis.fetch,
  httpRequest: http.request,
  httpsRequest: https.request,
  netConnect: net.connect,
  tlsConnect: tls.connect,
  dnsLookup: dns.lookup,
};
const deny = (kind) => (target) => {
  networkAttempts.push(
    `${kind}:${String(target?.href ?? target ?? 'unknown')}`,
  );
  throw new Error(`network disabled by spike: ${kind}`);
};
globalThis.fetch = deny('fetch');
http.request = deny('http.request');
https.request = deny('https.request');
net.connect = deny('net.connect');
tls.connect = deny('tls.connect');
dns.lookup = deny('dns.lookup');

let runtime;
try {
  const { DocxEditor } = await import('@docx-editor.dev/editor-api');
  runtime = await DocxEditor.createServer(workerData.bytes, {
    author: workerData.author,
  });
  await runtime.run(async (context) => {
    const matches = context.document.body.search('within 7 days', {
      matchCase: true,
    });
    matches.load('items');
    await context.sync();
    context.document.changeTrackingMode = 'TrackMineOnly';
    if (matches.items.length === 1)
      matches.items[0].insertText('within 30 days', 'Replace');
    await context.sync();
  });
  const saved = await runtime.save();
  const { createServerAutomationHost } =
    await import('@docx-editor.dev/core/automation');
  const opened = createServerAutomationHost(saved);
  assert.equal(opened.ok, true, 'worker automation host open failed');
  const host = opened.host;
  let automation;
  try {
    const document = host.execute({ operations: [{ op: 'getDocument' }] })
      .results[0].value.handle;
    const body = host.execute({
      operations: [{ op: 'getBody', document }],
    }).results[0].value.handle;
    const revisions = host.execute({
      operations: [{ op: 'getRevisions', body }],
    }).results[0].value.handles;
    const decision = host.execute({
      operations: [
        {
          op: 'resolveRevisionBatch',
          body,
          action: 'accept',
          revisions,
        },
      ],
    });
    const result = decision.results[0];
    const remaining = host.execute({
      operations: [{ op: 'getRevisions', body }],
    }).results[0].value.handles.length;
    const decisionSaved = host.save();
    automation = {
      listed: revisions.length,
      operationOk: decision.ok,
      status: result.status,
      resolvedCount: result.value?.result?.resolved.length ?? null,
      skippedCount: result.value?.result?.skipped.length ?? null,
      remaining,
      savedBytes: decisionSaved.ok ? decisionSaved.bytes.length : null,
    };
    assert.equal(automation.listed, 2, 'worker automation revision count');
    assert.equal(
      automation.operationOk,
      true,
      'worker automation decision failed',
    );
    assert.equal(automation.status, 'ok', 'worker automation batch refused');
    assert.equal(
      automation.resolvedCount,
      2,
      'worker automation resolved count',
    );
    assert.equal(
      automation.skippedCount,
      0,
      'worker automation skipped revision',
    );
    assert.equal(automation.remaining, 0, 'worker automation left revisions');
    assert.ok(automation.savedBytes > 0, 'worker automation save failed');
  } finally {
    host.dispose();
  }
  parentPort.postMessage({ ok: true, saved, networkAttempts, automation }, [
    saved.buffer,
  ]);
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
} finally {
  runtime?.dispose();
  globalThis.fetch = original.fetch;
  http.request = original.httpRequest;
  https.request = original.httpsRequest;
  net.connect = original.netConnect;
  tls.connect = original.tlsConnect;
  dns.lookup = original.dnsLookup;
}
