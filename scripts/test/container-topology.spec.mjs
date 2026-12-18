import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { composeEnvironment } from '../compose-environment.mjs';
import { composeArgs } from '../compose-runner.mjs';
import { readContainerImages } from '../container-images.mjs';
test('rendered Compose shares image pins, preserves topology and scopes secrets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lexon-compose-contract-'));
  try {
    const env = await composeEnvironment(
      Object.fromEntries(
        [
          'POSTGRES_ADMIN_PASSWORD',
          'DATABASE_MIGRATOR_PASSWORD',
          'DATABASE_APP_PASSWORD',
          'DATABASE_AUTH_PASSWORD',
          'DATABASE_SETUP_PASSWORD',
          'AUTH_SECRET',
          'AUTH_AUDIT_HMAC_SECRET',
          'SMTP_URL',
          'SMTP_FROM',
          'VALKEY_PASSWORD',
          'S3_ACCESS_KEY',
          'S3_SECRET_KEY',
          'S3_BUCKET',
          'DOCUMENT_OBJECT_KEK',
        ].map((key) => [key, 'test-only-' + key]),
      ),
      directory,
    );
    const images = readContainerImages('config/container-images.env');
    const output = await promisify(execFile)(
      'docker',
      composeArgs('lexon-dev', ['config', '--format', 'json']),
      { env: { ...process.env, ...env } },
    );
    const config = JSON.parse(output.stdout);
    const services = config.services;
    for (const key of ['valkey', 'seaweedfs'])
      assert.equal(services[key].image, images[key]);
    // F8 task 2: postgres is no longer a runtime pull of the pinned image —
    // the lexon_indonesian text-search configuration needs dictionary files
    // baked onto the server filesystem, so infra/postgres/ builds a local
    // derivative. The supply-chain contract is unchanged and mirrors the
    // LibreOffice sandbox exactly: only the digest-pinned base enters the
    // rendered topology, as a build arg, and the service carries no unpinned
    // image reference at all.
    assert.equal(
      services.postgres.image,
      undefined,
      'locally built postgres must not carry an unpinned image reference',
    );
    assert.equal(
      services.postgres.build.args.POSTGRES_IMAGE,
      images.postgres,
      'postgres build must use the digest-pinned base',
    );
    assert.ok(
      services.postgres.build.context.endsWith('infra/postgres'),
      'postgres build context must be the infra/postgres derivative',
    );
    assert.equal(services.postgres.mem_limit, String(1024 * 1024 * 1024));
    assert.equal(services.valkey.mem_limit, String(1024 * 1024 * 1024));
    assert.match(services.valkey.command.join(' '), /--maxmemory 768mb/);
    assert.notEqual(config.networks.edge.internal, true);
    assert.equal(config.networks.core.internal, true);
    assert.equal(config.networks.sandbox.internal, true);
    assert.deepEqual(Object.keys(services.frontend.networks), ['edge']);
    assert.deepEqual(Object.keys(services['document-worker'].networks).sort(), [
      'core',
      'sandbox',
    ]);
    // LEX-ARC-001 §5.3 / F7.1 task 10b: the Document Worker is the OCR
    // envelope — 3 GiB, 2 CPU, with /tmp explicitly sized at the same 3 GiB
    // boundary (tmpfs pages count inside the memory cgroup).
    assert.equal(
      services['document-worker'].mem_limit,
      String(3 * 1024 * 1024 * 1024),
    );
    assert.equal(services['document-worker'].cpus, 2);
    assert.ok(
      services['document-worker'].tmpfs.includes(
        '/tmp:size=3221225472,uid=1000,gid=1000,mode=0700',
      ),
    );
    for (const service of Object.values(services)) {
      assert.ok(service.mem_limit > 0);
      assert.ok(service.cpus > 0);
    }
    for (const service of [
      'api',
      'ai-worker',
      'document-worker',
      'dispatcher',
    ]) {
      assert.equal(services[service].build.args.NODE_IMAGE, images.node);
      assert.ok(
        services[service].tmpfs.some((mount) =>
          mount.startsWith('/run/lexon/health:'),
        ),
      );
      assert.equal(services[service].environment.DATABASE_ADMIN_URL, undefined);
      assert.equal(
        services[service].environment.DATABASE_MIGRATOR_URL,
        undefined,
      );
    }
    assert.equal(
      services['ai-worker'].environment.S3_ENDPOINT,
      'http://seaweedfs:8333',
      'ai-worker receives object storage for approved editor writes',
    );
    assert.equal(
      services['ai-worker'].environment.DOCUMENT_OBJECT_KEK,
      'test-only-DOCUMENT_OBJECT_KEK',
      'ai-worker receives the document object key for encrypted editor artifacts',
    );
    assert.equal(
      services['ai-worker'].depends_on['storage-bootstrap']?.condition,
      'service_completed_successfully',
    );
    for (const name of Object.keys(services.frontend.environment))
      assert.doesNotMatch(name, /DATABASE|VALKEY|S3_|API_KEY/);
    assert.equal(services.postgres.ports, undefined);
    assert.equal(services.valkey.ports, undefined);
    // SeaweedFS is the deliberate exception to the no-published-ports rule:
    // browsers write presigned objects directly to the gateway in every
    // deployment shape, so the S3 port publishes loopback-scoped on the edge
    // network (an internal-only network cannot publish at all).
    // F7.1 task 10b worst-case OCR proof: one encrypted 500-page object is
    // larger than the old 256 MiB SeaweedFS cgroup all by itself. The object
    // gateway is proof infrastructure, not the OCR memory envelope; it needs
    // enough headroom to accept and serve that object while the document
    // worker remains capped at exactly 3 GiB.
    assert.equal(services.seaweedfs.mem_limit, String(2 * 1024 * 1024 * 1024));
    // Batched redo checkpoints intentionally leave superseded objects for
    // the reconciliation/retention lane. A 500-page worst-case proof can
    // therefore hold more than 11 GB of checkpoint generations before task
    // 14 exists; 128 volumes x 128 MiB gives the local gateway 16 GiB of
    // allocatable capacity rather than the stock 4 GiB ceiling that filled
    // after eleven checkpoint batches in the measured proof.
    const seaweedCommand = services.seaweedfs.command.join(' ');
    assert.ok(seaweedCommand.includes('-volume.max=128'));
    assert.ok(seaweedCommand.includes('-master.volumeSizeLimitMB=128'));
    assert.deepEqual(Object.keys(services.seaweedfs.networks).sort(), [
      'core',
      'edge',
    ]);
    assert.deepEqual(services.seaweedfs.ports, [
      {
        host_ip: '127.0.0.1',
        mode: 'ingress',
        protocol: 'tcp',
        published: '8333',
        target: 8333,
      },
    ]);
    // ClamAV split topology plus the LibreOffice sandbox: nine pinned images
    // total. clamd is sandbox-only, freshclam the sole controlled-egress
    // sidecar on the signature volume.
    assert.equal(Object.keys(images).length, 13);
    for (const key of ['otelCollector', 'sentryRelay', 'rclone'])
      assert.match(
        images[key],
        /^[\w./-]+:[\w][\w.-]*@sha256:[a-f0-9]{64}$/,
        `${key} image must carry an exact tag and digest`,
      );
    assert.equal(services.clamav.image, images.clamav);
    assert.equal(services['clamav-freshclam'].image, images.clamav);
    assert.deepEqual(Object.keys(services.clamav.networks), ['sandbox']);
    assert.deepEqual(Object.keys(services['clamav-freshclam'].networks), [
      'egress',
    ]);
    assert.equal(services.clamav.ports, undefined);
    assert.equal(services['clamav-freshclam'].ports, undefined);
    const signatureVolume = (service) =>
      service.volumes.find((volume) => volume.target === '/var/lib/clamav');
    assert.equal(signatureVolume(services.clamav).source, 'clamav-signatures');
    assert.equal(
      signatureVolume(services['clamav-freshclam']).source,
      'clamav-signatures',
    );
    assert.equal(config.volumes['clamav-signatures'].driver, undefined);
    // LEX-ARC-001 §5.3: the reduced-memory development/staging profile
    // serializes signature reloads instead of holding two scanning engines.
    assert.equal(
      services.clamav.environment.CLAMD_CONF_ConcurrentDatabaseReload,
      'no',
    );
    // The seed populates the offline fixture database before clamd starts so
    // EICAR detection never depends on freshclam completing a download.
    assert.equal(services['clamav-seed'].image, images.clamav);
    assert.ok(
      services.clamav.depends_on?.['clamav-seed']?.condition ===
        'service_completed_successfully',
    );
    for (const service of ['clamav', 'clamav-seed'])
      assert.ok(
        !Object.keys(services[service].networks ?? {}).includes('egress'),
        `${service} must not reach egress`,
      );
    // LibreOffice conversion sandbox: locally built like the backend images,
    // with only its digest-pinned Debian base coming through the manifest.
    const libreoffice = services['libreoffice-sandbox'];
    assert.equal(
      libreoffice.build.args.DEBIAN_IMAGE,
      images.debian,
      'sandbox build must use the digest-pinned Debian base',
    );
    assert.equal(libreoffice.image, undefined);
    assert.deepEqual(Object.keys(libreoffice.networks), ['sandbox']);
    assert.equal(libreoffice.ports, undefined);
    assert.equal(libreoffice.read_only, true);
    assert.deepEqual(libreoffice.cap_drop, ['ALL']);
    assert.ok(
      libreoffice.security_opt?.some((value) =>
        value.startsWith('no-new-privileges'),
      ),
    );
    assert.equal(libreoffice.user, '1001:1001');
    assert.equal(libreoffice.mem_limit, String(2 * 1024 * 1024 * 1024));
    assert.equal(libreoffice.cpus, 1);
    assert.ok(
      libreoffice.tmpfs.includes(
        '/tmp:size=67108864,uid=1001,gid=1001,mode=0700',
      ),
    );
    assert.ok(
      libreoffice.tmpfs.includes(
        '/work:size=536870912,uid=1001,gid=1001,mode=0700',
      ),
    );
    assert.ok(libreoffice.healthcheck.test.join(' ').includes('/health'));
    const configFile = JSON.parse(await readFile(env.S3_CONFIG_PATH, 'utf8'));
    assert.equal(
      configFile.identities[0].credentials[0].secretKey,
      env.S3_SECRET_KEY,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
