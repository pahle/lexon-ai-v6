// F7.1 task 7 step 1 — worker-side LibreOffice sandbox client contract.
// The sandbox HTTP contract is the reviewer-ruled shape of spec §3.5:
// POST /convert with a required Content-Length answers PDF bytes (200),
// busy (503), timeout (504), or conversion_failed (422). These tests pin the
// client mapping against a local mock server; the compose-backed integration
// specs prove the same mappings against the real sandbox.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import {
  LibreOfficeClient,
  LibreOfficeUnavailableError,
} from '../../src/modules/documents/pipeline/libreoffice-client.js';

const pdfBytes = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf,
  0xd3, 0x0a,
]);

interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  bodyLength: number;
}

interface MockReply {
  status: number;
  headers?: Record<string, string>;
  body?: Buffer;
  /** When true the server accepts the request and never answers. */
  hang?: boolean;
}

function startMock(reply: MockReply | ((path: string) => MockReply)) {
  const requests: RecordedRequest[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        bodyLength: Buffer.concat(chunks).length,
      });
      const selected =
        typeof reply === 'function' ? reply(request.url ?? '') : reply;
      if (selected.hang) return;
      response.writeHead(selected.status, selected.headers ?? {});
      response.end(selected.body ?? Buffer.alloc(0));
    });
  });
  return { server, requests };
}

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()!;
    await new Promise((resolve) => server.close(resolve));
  }
});

async function bootMock(reply: MockReply | ((path: string) => MockReply)) {
  const { server, requests } = startMock(reply);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { port, requests };
}

function clientOptions(port: number) {
  return {
    host: '127.0.0.1',
    port,
    killTimeoutMs: 4_000,
    clientTimeoutMs: 5_000,
  };
}

describe('LibreOfficeClient configuration invariant (spec §3.5)', () => {
  test('the client timeout must be configured strictly longer than the sandbox kill timeout', () => {
    // The wrapper always answers first: a killed conversion returns as a
    // distinct timeout result rather than a client abort. A client timeout at
    // or below the kill timeout would make the client abort the enforcement
    // mechanism — fail closed at construction instead.
    expect(
      () =>
        new LibreOfficeClient({
          ...clientOptions(8080),
          clientTimeoutMs: 4_000,
        }),
    ).toThrow(/timeout/);
    expect(
      () =>
        new LibreOfficeClient({
          ...clientOptions(8080),
          clientTimeoutMs: 3_999,
        }),
    ).toThrow(/timeout/);
    expect(
      () =>
        new LibreOfficeClient({
          ...clientOptions(8080),
          clientTimeoutMs: 4_001,
        }),
    ).not.toThrow();
  });

  test('rejects invalid ports and zero-length timeout configuration', () => {
    expect(() => new LibreOfficeClient({ ...clientOptions(0) })).toThrow();
    expect(() => new LibreOfficeClient({ ...clientOptions(65536) })).toThrow();
    expect(
      () =>
        new LibreOfficeClient({
          ...clientOptions(8080),
          killTimeoutMs: 0,
          clientTimeoutMs: 1,
        }),
    ).toThrow();
  });
});

describe('LibreOfficeClient conversion contract', () => {
  test('a small DOC conversion returns the PDF bytes through a bare POST /convert', async () => {
    const { port, requests } = await bootMock({
      status: 200,
      headers: { 'content-type': 'application/pdf' },
      body: Buffer.from(pdfBytes),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    const doc = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3,
    ]);
    const outcome = await client.convertToPdf(doc);
    expect(outcome).toEqual({ status: 'converted', pdf: pdfBytes });

    // The contract carries exactly bytes in, bytes out: no object keys, no
    // file names, no query parameters anywhere in the request path.
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/convert');
    // The sandbox requires a real Content-Length — never chunked transfer.
    expect(request.headers['content-length']).toBe(String(doc.length));
    expect(request.headers['transfer-encoding']).toBeUndefined();
    expect(request.bodyLength).toBe(doc.length);
  });

  test('sandbox 503 (busy) maps to the retryable wait outcome', async () => {
    const { port } = await bootMock({
      status: 503,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"status":"busy"}'),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    await expect(client.convertToPdf(new Uint8Array([1]))).resolves.toEqual({
      status: 'busy',
    });
  });

  test('sandbox 504 (killed conversion) maps to the retryable timeout outcome', async () => {
    const { port } = await bootMock({
      status: 504,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"status":"timeout"}'),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    await expect(client.convertToPdf(new Uint8Array([1]))).resolves.toEqual({
      status: 'timeout',
    });
  });

  test('sandbox 422 maps to the corrupt-conversion outcome', async () => {
    const { port } = await bootMock({
      status: 422,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"status":"conversion_failed"}'),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    await expect(client.convertToPdf(new Uint8Array([1]))).resolves.toEqual({
      status: 'conversion_failed',
    });
  });

  test('a 200 answer without PDF magic is a protocol violation, never converted bytes', async () => {
    const { port } = await bootMock({
      status: 200,
      headers: { 'content-type': 'application/pdf' },
      body: Buffer.from('not a pdf at all'),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    await expect(
      client.convertToPdf(new Uint8Array([1])),
    ).rejects.toBeInstanceOf(LibreOfficeUnavailableError);
  });

  test('unexpected statuses and transport failure map to unavailable, never to outcomes', async () => {
    for (const status of [400, 411, 413, 500, 404]) {
      const { port } = await bootMock({ status });
      const client = new LibreOfficeClient(clientOptions(port));
      await expect(
        client.convertToPdf(new Uint8Array([1])),
      ).rejects.toBeInstanceOf(LibreOfficeUnavailableError);
    }
    // Nothing listens on the port: connect failure is the same safe class.
    const unreachable = new LibreOfficeClient(clientOptions(1));
    await expect(
      unreachable.convertToPdf(new Uint8Array([1])),
    ).rejects.toBeInstanceOf(LibreOfficeUnavailableError);
  });

  test('the client abort is a bounded unavailable error, and endpoint details never leak', async () => {
    const { port } = await bootMock({ status: 200, hang: true });
    const client = new LibreOfficeClient({
      host: '127.0.0.1',
      port,
      killTimeoutMs: 100,
      clientTimeoutMs: 300,
    });
    const started = Date.now();
    await expect(
      client.convertToPdf(new Uint8Array([1])),
    ).rejects.toBeInstanceOf(LibreOfficeUnavailableError);
    expect(Date.now() - started).toBeLessThan(3_000);
    try {
      await client.convertToPdf(new Uint8Array([1]));
      expect.unreachable('must throw');
    } catch (error) {
      // K1-adjacent hygiene: the fixed error message carries no host, port,
      // socket, or undici internals.
      expect(String(error)).not.toContain(String(port));
      expect(String(error)).not.toContain('127.0.0.1');
    }
  });

  test('input beyond the 50 MiB contract cap fails closed before any request', async () => {
    const { port, requests } = await bootMock({
      status: 200,
      headers: { 'content-type': 'application/pdf' },
      body: Buffer.from(pdfBytes),
    });
    const client = new LibreOfficeClient(clientOptions(port));
    const oversized = new Uint8Array(50 * 1024 * 1024 + 1);
    await expect(client.convertToPdf(oversized)).rejects.toThrow(
      'Conversion input exceeds the contract cap',
    );
    expect(requests).toHaveLength(0);
  });
});
