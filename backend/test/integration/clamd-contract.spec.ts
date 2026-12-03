// ClamAV 1.5.4 split-topology contract: the pinned image plus the offline
// fixture signature database detects EICAR with no freshclam download. The
// probe speaks raw INSTREAM framing (4-byte network-order chunks, zero
// terminator) exactly as the scan pipeline will; VERSIONCOMMANDS is the
// documented compatibility probe. Local signature databases are reported
// with the .UNOFFICIAL suffix, which also proves the match came from the
// fixture rather than any image-bundled database.
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';
import { chmod, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { readContainerImages } from '../../../scripts/container-images.mjs';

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
  // The pinned image bundles a build-time database under /var/lib/clamav,
  // which in Compose is shadowed entirely by the empty signature volume:
  // there the fixture is the only database until freshclam completes. The
  // bind-mounted fixture-only directory here reproduces exactly the Compose
  // volume condition, so EICAR detection can only come from the fixture.
  const fixtureDirectory = await mkdtemp(join(tmpdir(), 'clamd-fixture-'));
  // The image init unconditionally `chown -R clamav:clamav /var/lib/clamav`,
  // which on a Linux host transfers the bind-mounted directory's ownership to
  // the container uid (macOS virtiofs masks this). mkdtemp's 0700 would then
  // lock the host test process out of its own fixture — the CI EACCES — so
  // the directory must stay world-traversable and world-writable for cleanup.
  await chmod(fixtureDirectory, 0o777);
  await writeFile(join(fixtureDirectory, 'eicar.hdb'), fixture);
  await chmod(join(fixtureDirectory, 'eicar.hdb'), 0o644);
  const container = await new GenericContainer(images.clamav)
    .withCommand(['--foreground'])
    .withEnvironment({ CLAMD_CONF_TCPAddr: '0.0.0.0' })
    .withBindMounts([
      { source: fixtureDirectory, target: '/var/lib/clamav', mode: 'rw' },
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
    await rm(fixtureDirectory, { recursive: true, force: true });
  }
}, 180000);
