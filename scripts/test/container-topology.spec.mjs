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
    for (const key of ['postgres', 'valkey', 'seaweedfs'])
      assert.equal(services[key].image, images[key]);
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
    for (const name of Object.keys(services.frontend.environment))
      assert.doesNotMatch(name, /DATABASE|VALKEY|S3_|API_KEY/);
    assert.equal(services.postgres.ports, undefined);
    assert.equal(services.valkey.ports, undefined);
    // SeaweedFS is the deliberate exception to the no-published-ports rule:
    // browsers write presigned objects directly to the gateway in every
    // deployment shape, so the S3 port publishes loopback-scoped on the edge
    // network (an internal-only network cannot publish at all).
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
    assert.equal(Object.keys(images).length, 9);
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
