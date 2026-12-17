import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';

const deny = (kind) => () => {
  throw new Error(`network disabled by F19 S1 spike: ${kind}`);
};
globalThis.fetch = deny('fetch');
http.request = deny('http.request');
https.request = deny('https.request');
net.connect = deny('net.connect');
net.createConnection = deny('net.createConnection');
tls.connect = deny('tls.connect');
dns.lookup = deny('dns.lookup');
dns.resolve = deny('dns.resolve');

await import('../../../dist/modules/editor/editor-worker.js');
