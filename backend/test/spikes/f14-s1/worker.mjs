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
  parentPort.postMessage({ ok: true, saved, networkAttempts }, [saved.buffer]);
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
