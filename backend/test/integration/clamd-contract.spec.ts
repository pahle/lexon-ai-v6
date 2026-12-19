// ClamAV 1.5.4 split-topology contract: the pinned image plus the offline
// fixture signature database detects EICAR with no freshclam download. The
// probe speaks raw INSTREAM framing (4-byte network-order chunks, zero
// terminator) exactly as the scan pipeline will; VERSIONCOMMANDS is the
// documented compatibility probe. Local signature databases are reported
// with the .UNOFFICIAL suffix, which also proves the match came from the
// fixture rather than any image-bundled database.
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { Readable } from 'node:stream';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';

const EICAR =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

function session(host: string, port: number) {
  const socket = connect({ host, port });
  socket.setNoDelay(true);
  let buffer = Buffer.alloc(0);
  const waiters: ((data: Buffer) => void)[] = [];
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (const waiter of waiters.splice(0)) waiter(buffer);
  });
  const readLine = () =>
    new Promise<string>((resolve, reject) => {
      const attempt = (data: Buffer) => {
        const end = data.indexOf(0);
        const newline = data.indexOf(10);
        const cut = end === -1 ? newline : end;
        if (cut === -1) {
          waiters.push(attempt);
          return;
        }
        resolve(data.subarray(0, cut).toString('utf8'));
      };
      attempt(buffer);
      socket.once('error', reject);
      setTimeout(() => reject(new Error('clamd read timeout')), 5000);
    });
  return { socket, readLine };
}

async function instream(
  host: string,
  port: number,
  body: Buffer,
): Promise<string> {
  const { socket, readLine } = session(host, port);
  try {
    socket.write('zINSTREAM\0');
    for (let offset = 0; offset < body.length; offset += 1024) {
      const chunk = body.subarray(offset, offset + 1024);
      const header = Buffer.alloc(4);
      header.writeUInt32BE(chunk.length);
      socket.write(header);
      socket.write(chunk);
    }
    const terminator = Buffer.alloc(4);
    socket.write(terminator);
    return await readLine();
  } finally {
    socket.destroy();
  }
}

test('pinned clamd with the offline fixture database detects EICAR without freshclam', async () => {
  const images = readContainerImages(
    new URL('../../../config/container-images.env', import.meta.url).pathname,
  );
  const fixture = readFileSync(
    new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
  );
  // The pinned image bundles a build-time database at /var/lib/clamav —
  // detection could come from there instead of the fixture, so the fixture
  // is copied into the container at its own path and DatabaseDirectory is
  // redirected: clamd loads signatures only from the fixture directory and
  // the bundled database is never consulted. Copying into the container
  // filesystem (rather than bind-mounting a host directory) keeps the test
  // independent of host/container uid mapping — the image init chowns
  // /var/lib/clamav recursively, which on Linux transfers ownership of a
  // bind-mounted host directory to the container uid and makes the host
  // test process's own cleanup fail under /tmp's sticky bit.
  const container = await new GenericContainer(images.clamav)
    .withCommand(['--foreground'])
    .withEnvironment({
      CLAMD_CONF_TCPAddr: '0.0.0.0',
      CLAMD_CONF_DatabaseDirectory: '/fixture-db',
      // Same stream ceiling the compose service uses for the product's
      // 50 MiB upload bound; without it this contract would only retest the
      // daemon's legacy 25 MiB default.
      CLAMD_CONF_StreamMaxLength: '50M',
      CLAMD_CONF_MaxScanSize: '150M',
      CLAMD_CONF_MaxFileSize: '50M',
    })
    .withCopyContentToContainer([
      { content: fixture, target: '/fixture-db/eicar.hdb', mode: 0o644 },
    ])
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120000)
    .start();
  try {
    const host = container.getHost();
    const port = container.getMappedPort(3310);
    const infected = await instream(host, port, Buffer.from(EICAR));
    expect(infected).toBe('stream: Eicar-Test-Signature.UNOFFICIAL FOUND');
    const clean = await instream(host, port, Buffer.from('clean document'));
    expect(clean).toBe('stream: OK');

    // Behavior 18 sizing contract: a roughly 30 MiB clean file must pass
    // through INSTREAM without the daemon's legacy 25 MiB ceiling or the
    // client's former fixed five-second whole-file budget misclassifying it
    // as scan-unavailable.
    const large = Buffer.alloc(30 * 1024 * 1024, 0x61);
    const client = new ClamdClient({ host, port });
    await expect(client.scan(Readable.from([large]))).resolves.toBe('clean');

    const { socket, readLine } = session(host, port);
    try {
      socket.write('zVERSIONCOMMANDS\0');
      const version = await readLine();
      expect(version).toContain('ClamAV');
    } finally {
      socket.destroy();
    }
  } finally {
    await container.stop();
  }
}, 180000);
