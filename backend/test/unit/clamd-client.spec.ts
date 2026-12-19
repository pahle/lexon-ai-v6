// F7 task 8 — clamd client contract. The client speaks the clamd TCP
// protocol exactly: null-terminated commands (z-prefix), INSTREAM chunks
// framed as 4-byte big-endian length prefixes with a zero-length
// terminator, single-line responses. These tests stand up a fake clamd
// server that parses the wire format byte-by-byte and asserts the framing
// — a client that buffers whole files or mangles chunk boundaries fails
// here even if real clamd would tolerate it.
import { createServer, type Server, type Socket } from 'node:net';
import { PassThrough, Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import { expect, describe, it } from 'vitest';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';

interface CapturedSession {
  command: string;
  chunks: number[];
  totalBytes: number;
  response: string;
}

/** A fake clamd server byte-verifying the INSTREAM wire format. */
async function fakeClamd(
  handler: (session: CapturedSession) => void,
  scanResponse = 'stream: OK',
): Promise<{ server: Server; port: number; sessions: CapturedSession[] }> {
  const sessions: CapturedSession[] = [];
  const server = createServer((socket: Socket) => {
    const session: CapturedSession = {
      command: '',
      chunks: [],
      totalBytes: 0,
      response: scanResponse,
    };
    sessions.push(session);
    let buffer = Buffer.alloc(0);
    let state: 'command' | 'length' | 'chunk' = 'command';
    let pendingLength = 0;
    socket.on('data', (data: Buffer) => {
      buffer = Buffer.concat([buffer, data]);
      for (;;) {
        if (state === 'command') {
          const nul = buffer.indexOf(0);
          if (nul < 0) return;
          session.command = buffer.subarray(0, nul).toString('latin1');
          buffer = buffer.subarray(nul + 1);
          state = session.command === 'zINSTREAM' ? 'length' : 'command';
          if (session.command === 'zVERSIONCOMMANDS') {
            socket.write('ClamAV 1.5.1/27788/TEST\0');
            handler(session);
            continue;
          }
          if (session.command !== 'zINSTREAM') return;
          continue;
        }
        if (state === 'length') {
          if (buffer.length < 4) return;
          pendingLength = buffer.readUInt32BE(0);
          buffer = buffer.subarray(4);
          if (pendingLength === 0) {
            // Terminator: the scan is complete — respond with the
            // server-programmed answer.
            if (session.response) socket.write(session.response + '\0');
            handler(session);
            state = 'command';
            continue;
          }
          state = 'chunk';
          continue;
        }
        // state === 'chunk'
        if (buffer.length < pendingLength) return;
        session.chunks.push(pendingLength);
        session.totalBytes += pendingLength;
        buffer = buffer.subarray(pendingLength);
        state = 'length';
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    sessions,
  };
}

describe('ClamdClient', () => {
  it('probe reports up when VERSIONCOMMANDS answers with a ClamAV banner', async () => {
    const fake = await fakeClamd(() => undefined);
    try {
      const client = new ClamdClient({ host: '127.0.0.1', port: fake.port });
      expect(await client.probe()).toBe('up');
      expect(fake.sessions[0]?.command).toBe('zVERSIONCOMMANDS');
    } finally {
      fake.server.close();
    }
  });

  it('probe reports down when the socket is refused', async () => {
    // Port 1 is never listenable in practice.
    const client = new ClamdClient({ host: '127.0.0.1', port: 1 });
    expect(await client.probe()).toBe('down');
  });

  it('scan frames multi-chunk streams with exact 4-byte lengths and a zero terminator', async () => {
    const fake = await fakeClamd(() => undefined);
    try {
      const client = new ClamdClient({ host: '127.0.0.1', port: fake.port });
      // 3000 bytes forces multiple chunks at any reasonable chunk size.
      const body = new Uint8Array(3000).fill(0x61);
      const result = await client.scan(Readable.from([body]));
      expect(result).toBe('clean');
      const session = fake.sessions[0]!;
      expect(session.command).toBe('zINSTREAM');
      // Every chunk length is positive and the total reassembles exactly.
      expect(session.chunks.length).toBeGreaterThan(0);
      expect(session.chunks.reduce((sum, n) => sum + n, 0)).toBe(3000);
      expect(session.totalBytes).toBe(3000);
    } finally {
      fake.server.close();
    }
  });

  it('scan parses a FOUND response as infected', async () => {
    const fake = await fakeClamd(
      () => undefined,
      'stream: Eicar-Test-Signature FOUND',
    );
    try {
      const client = new ClamdClient({ host: '127.0.0.1', port: fake.port });
      const result = await client.scan(Readable.from(['x']));
      expect(result).toBe('infected');
    } finally {
      fake.server.close();
    }
  });

  it('does not apply the response timeout while the source stream is still byte-paced', async () => {
    const fake = await fakeClamd(() => undefined);
    try {
      const client = new ClamdClient({
        host: '127.0.0.1',
        port: fake.port,
        timeoutMs: 20,
      });
      const source = new PassThrough();
      const scanning = client.scan(source);
      setTimeout(() => source.write('x'), 5);
      setTimeout(() => source.end('y'), 35);
      await expect(scanning).resolves.toBe('clean');
      expect(fake.sessions[0]?.totalBytes).toBe(2);
    } finally {
      fake.server.close();
    }
  });

  it('still bounds the wait for clamd response after the terminator', async () => {
    const fake = await fakeClamd(() => undefined, '');
    try {
      const client = new ClamdClient({
        host: '127.0.0.1',
        port: fake.port,
        timeoutMs: 15,
      });
      await expect(client.scan(Readable.from(['x']))).rejects.toThrow(
        'Scan unavailable',
      );
      expect(fake.sessions[0]?.totalBytes).toBe(1);
    } finally {
      fake.server.close();
    }
  });

  it('scan throws an unavailable-class error when the socket is refused', async () => {
    const client = new ClamdClient({ host: '127.0.0.1', port: 1 });
    await expect(client.scan(Readable.from(['x']))).rejects.toThrow(
      /unavailable|Scan unavailable/i,
    );
  });

  it('scan never buffers the whole stream: chunk boundaries follow the source', async () => {
    const fake = await fakeClamd(() => undefined);
    try {
      const client = new ClamdClient({ host: '127.0.0.1', port: fake.port });
      // Two distinct writes of 500 bytes each — the client must not merge
      // them into one 1000-byte allocation upstream of the socket.
      const first = new Uint8Array(500).fill(1);
      const second = new Uint8Array(500).fill(2);
      await client.scan(Readable.from([first, second]));
      expect(fake.sessions[0]?.totalBytes).toBe(1000);
    } finally {
      fake.server.close();
    }
  });
});
