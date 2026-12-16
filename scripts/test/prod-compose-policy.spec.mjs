import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readContainerImages } from '../container-images.mjs';

const root = new URL('../../', import.meta.url).pathname;
const images = readContainerImages(join(root, 'config/container-images.env'));

// Secrets rendering: docker compose config requires every referenced secret
// file to exist, so point LEXON_SECRETS_DIR at a scratch directory carrying
// placeholder files for every declared secret.
const scratch = mkdtempSync(join(tmpdir(), 'lexon-f20-policy-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

function render(files) {
  const args = ['compose'];
  for (const file of files) args.push('-f', join(root, file));
  args.push('config', '--format', 'json');
  let stdout;
  try {
    stdout = execFileSync('docker', args, {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        ...Object.fromEntries(
          Object.entries(images).map(([key, value]) => [
            `${key.replace(/[A-Z]/gu, (c) => `_${c}`).toUpperCase()}_IMAGE`,
            value,
          ]),
        ),
        LEXON_SECRETS_DIR: scratch,
        COMPOSE_PROJECT_NAME: 'lexon-f20-policy',
        LEXON_APP_HOST: 'app.example.test',
        LEXON_S3_HOST: 's3.example.test',
        LEXON_ADDIN_HOST: 'addin.example.test',
        SMTP_FROM: 'lexon@example.test',
        S3_BUCKET: 'lexon-objects',
      },
    }).toString();
  } catch (error) {
    throw new Error(
      `docker compose config failed: ${error.stderr?.toString() ?? error.message}`,
      { cause: error },
    );
  }
  return JSON.parse(stdout);
}

// The secrets directory is seeded lazily after the first render attempt tells
// us which secrets the compose file declares; simpler: read the compose file
// and pre-create every file it references.
function seedSecrets() {
  const source = execFileSync(
    'sed',
    ['-n', '/^secrets:/,$p', join(root, 'infra/compose.prod.yml')],
    { maxBuffer: 1024 * 1024 },
  ).toString();
  const names = [...source.matchAll(/^ {2}([a-z0-9_]+):\n {4}file: /gmu)].map(
    (match) => match[1],
  );
  assert.ok(names.length > 10, 'compose.prod.yml declares many file secrets');
  for (const name of names) {
    mkdirSync(scratch, { recursive: true });
    writeFileSync(join(scratch, name), `policy-fixture-${name}\n`);
  }
  return names;
}

seedSecrets();
const prod = render(['infra/compose.prod.yml']);
const staging = render(['infra/compose.prod.yml', 'infra/compose.staging.yml']);

const PINNED = /^[\w./-]+:[\w][\w.-]*@sha256:[a-f0-9]{64}$/u;
const ONE_SHOT = new Set([
  'bootstrap',
  'migrate',
  'storage-bootstrap',
  'admin-setup',
]);

test('every image reference is digest-pinned and matches the manifest', () => {
  const manifestValues = new Set(Object.values(images));
  for (const [name, service] of Object.entries(prod.services)) {
    if (service.image) {
      assert.match(
        service.image,
        PINNED,
        `${name} image must be digest-pinned`,
      );
      assert.ok(
        manifestValues.has(service.image),
        `${name} image must come from config/container-images.env`,
      );
    }
    if (service.build?.args) {
      for (const [arg, value] of Object.entries(service.build.args)) {
        if (arg.endsWith('_IMAGE')) {
          assert.match(
            value,
            PINNED,
            `${name} build arg ${arg} must be digest-pinned`,
          );
          assert.ok(
            manifestValues.has(value),
            `${name} build arg ${arg} must come from the manifest`,
          );
        }
      }
    }
  }
});

test('zero dev-only services and zero local-development flags', () => {
  assert.equal(prod.services.mailpit, undefined);
  assert.equal(prod.services['clamav-seed'], undefined);
  for (const [name, service] of Object.entries(prod.services)) {
    const env = service.environment ?? {};
    assert.notEqual(
      env.AUTH_LOCAL_DEVELOPMENT,
      'true',
      `${name} must not enable AUTH_LOCAL_DEVELOPMENT`,
    );
  }
});

test('only caddy publishes host ports, exactly 80 and 443', () => {
  for (const [name, service] of Object.entries(prod.services)) {
    const ports = service.ports ?? [];
    if (name === 'caddy') {
      const published = ports.map((p) => p.published).sort();
      assert.deepEqual(published, ['443', '80']);
    } else {
      assert.deepEqual(ports, [], `${name} must not publish ports`);
    }
  }
});

test('universal hardening on every service', () => {
  for (const [name, service] of Object.entries(prod.services)) {
    assert.equal(service.init, true, `${name} init`);
    assert.equal(service.read_only, true, `${name} read_only`);
    assert.deepEqual(service.cap_drop, ['ALL'], `${name} cap_drop`);
    assert.ok(
      (service.security_opt ?? []).some((v) =>
        v.startsWith('no-new-privileges'),
      ),
      `${name} no-new-privileges`,
    );
    assert.match(
      service.user ?? '',
      /^[1-9]\d*:\d+$/u,
      `${name} non-root explicit user`,
    );
    assert.notEqual(
      service.user.split(':')[0],
      '0',
      `${name} must not be uid 0`,
    );
    assert.ok(service.pids_limit > 0, `${name} pids_limit`);
    assert.ok(service.mem_limit > 0, `${name} mem_limit`);
    assert.ok(Number(service.cpus) > 0, `${name} cpus`);
    assert.ok(service.healthcheck?.test, `${name} healthcheck`);
  }
});

test('network topology matches the production isolation design', () => {
  assert.equal(prod.networks.edge.internal, true);
  assert.equal(prod.networks['s3-edge'].internal, true);
  assert.equal(prod.networks.core.internal, true);
  assert.equal(prod.networks.sandbox.internal, true);
  assert.notEqual(prod.networks.ingress.internal, true);
  assert.notEqual(prod.networks.egress.internal, true);

  const nets = (name) => Object.keys(prod.services[name].networks).sort();
  assert.deepEqual(nets('frontend'), ['edge']);
  assert.deepEqual(nets('postgres'), ['core']);
  assert.deepEqual(nets('valkey'), ['core']);
  assert.deepEqual(nets('seaweedfs'), ['core', 's3-edge']);
  assert.deepEqual(nets('api'), ['core', 'edge', 'egress']);
  assert.deepEqual(nets('ai-worker'), ['core', 'egress']);
  assert.deepEqual(nets('dispatcher'), ['core']);
  assert.deepEqual(nets('document-worker'), ['core', 'sandbox']);
  assert.deepEqual(nets('libreoffice-sandbox'), ['sandbox']);
  assert.deepEqual(nets('clamav'), ['sandbox']);
  assert.deepEqual(nets('clamav-freshclam'), ['egress']);
  assert.deepEqual(nets('caddy'), ['edge', 'ingress', 's3-edge']);
  assert.deepEqual(nets('otel-collector'), ['core', 'edge', 'egress']);
  assert.deepEqual(nets('sentry-relay'), ['core', 'edge', 'egress']);
  assert.deepEqual(nets('backup-egress'), ['core', 'egress']);
  assert.equal(
    prod.services.caddy.networks.edge.ipv4_address,
    '172.30.240.250',
  );
});

test('frontend carries zero secrets and zero secret environment', () => {
  const frontend = prod.services.frontend;
  assert.deepEqual(frontend.secrets ?? [], []);
  for (const key of Object.keys(frontend.environment ?? {}))
    assert.doesNotMatch(
      key,
      /PASSWORD|SECRET|KEY|TOKEN|CREDENTIAL|_FILE$|DATABASE|VALKEY|S3_ACCESS|S3_SECRET|OPENROUTER|SMTP_URL|SENTRY/u,
      `frontend env ${key} must not be sensitive`,
    );
});

test('secret-consuming services use *_FILE variables and never plaintext secrets', () => {
  for (const [name, service] of Object.entries(prod.services)) {
    for (const key of Object.keys(service.environment ?? {})) {
      assert.ok(
        !/^(?:DATABASE_\w*PASSWORD|AUTH_SECRET|AUTH_AUDIT_HMAC_SECRET|DOCUMENT_OBJECT_KEK|S3_ACCESS_KEY|S3_SECRET_KEY|OPENROUTER_API_KEY|SMTP_URL|SENTRY_DSN|VALKEY_PASSWORD|POSTGRES_PASSWORD)$/u.test(
          key,
        ),
        `${name} must not receive plaintext secret env ${key}`,
      );
    }
  }
  const apiEnv = prod.services.api.environment;
  assert.equal(apiEnv.DATABASE_APP_URL_FILE, '/run/secrets/database_app_url');
  assert.equal(apiEnv.AUTH_SECRET_FILE, '/run/secrets/auth_secret');
  assert.ok((prod.services.api.secrets ?? []).length > 0);
  assert.deepEqual(prod.services.caddy.secrets ?? [], []);
  assert.deepEqual(prod.services['otel-collector'].secrets ?? [], []);
  assert.deepEqual(prod.services.clamav.secrets ?? [], []);
  assert.deepEqual(prod.services['clamav-freshclam'].secrets ?? [], []);
  assert.deepEqual(prod.services['libreoffice-sandbox'].secrets ?? [], []);
});

test('ai-worker receives encrypted object storage wiring for approved editor writes', () => {
  const service = prod.services['ai-worker'];
  const environment = service.environment ?? {};
  assert.equal(environment.S3_ENDPOINT, 'http://seaweedfs:8333');
  assert.equal(environment.S3_ACCESS_KEY_FILE, '/run/secrets/s3_access_key');
  assert.equal(environment.S3_SECRET_KEY_FILE, '/run/secrets/s3_secret_key');
  assert.equal(
    environment.DOCUMENT_OBJECT_KEK_FILE,
    '/run/secrets/document_object_kek',
  );
  assert.equal(environment.DOCUMENT_OBJECT_KEK_KID, 'prod-v1');
  const secretNames = (service.secrets ?? []).map((secret) =>
    typeof secret === 'string' ? secret : secret.source,
  );
  for (const secret of [
    's3_access_key',
    's3_secret_key',
    'document_object_kek',
  ])
    assert.ok(secretNames.includes(secret), `ai-worker consumes ${secret}`);
  assert.equal(
    service.depends_on?.['storage-bootstrap']?.condition,
    'service_completed_successfully',
  );
});

test('resource profile matches LEX-ARC-001 section 5.3', () => {
  const expected = {
    postgres: ['4g', 2],
    valkey: ['1g', 0.5],
    seaweedfs: ['1g', 0.5],
    api: ['1536m', 1],
    frontend: ['768m', 0.5],
    'ai-worker': ['1g', 1],
    dispatcher: ['256m', 0.25],
    'document-worker': ['3g', 2],
    'libreoffice-sandbox': ['2g', 1],
    clamav: ['3g', 1],
    caddy: ['256m', 0.25],
    'clamav-freshclam': ['256m', 0.1],
    'otel-collector': ['256m', 0.25],
    'sentry-relay': ['256m', 0.25],
    'backup-egress': ['64m', 0.1],
  };
  const gib = 1024 * 1024 * 1024;
  const mib = 1024 * 1024;
  for (const [name, [memory, cpus]] of Object.entries(expected)) {
    const service = prod.services[name];
    assert.ok(service, `${name} exists`);
    const bytes = memory.endsWith('g')
      ? parseInt(memory) * gib
      : parseInt(memory) * mib;
    assert.equal(Number(service.mem_limit), bytes, `${name} mem_limit`);
    assert.equal(Number(service.cpus), cpus, `${name} cpus`);
  }
  const valkeyCommand = (prod.services.valkey.command ?? []).join(' ');
  for (const flag of [
    '--maxmemory 768mb',
    '--maxmemory-policy noeviction',
    '--appendonly yes',
    '--appendfsync everysec',
  ])
    assert.ok(valkeyCommand.includes(flag), `valkey ${flag}`);
  assert.ok(
    prod.services['document-worker'].tmpfs.some((mount) =>
      mount.startsWith('/tmp:size=3221225472'),
    ),
    'document-worker /tmp tmpfs 3g',
  );
});

test('non-root users match the verified image UIDs', () => {
  const users = {
    api: '1000:1000',
    'ai-worker': '1000:1000',
    'document-worker': '1000:1000',
    dispatcher: '1000:1000',
    frontend: '1000:1000',
    postgres: '999:999',
    valkey: '999:1000',
    seaweedfs: '1000:1000',
    clamav: '1000:1000',
    'clamav-freshclam': '1000:1000',
    'libreoffice-sandbox': '1001:1001',
    caddy: '1000:1000',
    'backup-egress': '1000:1000',
    'otel-collector': '10001:10001',
    'sentry-relay': '65532:65532',
  };
  for (const [name, user] of Object.entries(users))
    assert.equal(prod.services[name].user, user, `${name} user`);
});

test('file-backed secrets are readable only through the dedicated secret group', () => {
  const secretGid = '32017';
  for (const [name, service] of Object.entries(prod.services)) {
    const groups = (service.group_add ?? []).map(String);
    if ((service.secrets ?? []).length > 0)
      assert.ok(
        groups.includes(secretGid),
        `${name} consumes file-backed secrets and must group_add ${secretGid}`,
      );
    else
      assert.ok(
        !groups.includes(secretGid),
        `${name} consumes no secrets and must not receive group ${secretGid}`,
      );
  }
});

test('sentry relay explicitly loads its production config folder', () => {
  const command = prod.services['sentry-relay'].command ?? [];
  assert.deepEqual(
    Array.isArray(command) ? command : command.split(' '),
    ['run', '--config', '/etc/relay'],
    'managed relay must not boot with the image default no-config path',
  );
});

test('staging override lowers memory within the 16 GB envelope', () => {
  assert.equal(Number(staging.services.postgres.mem_limit), 2 * 1024 ** 3);
  assert.equal(Number(staging.services.clamav.mem_limit), 1536 * 1024 ** 2);
  assert.equal(
    Number(staging.services['document-worker'].mem_limit),
    2 * 1024 ** 3,
  );
  assert.equal(
    Number(staging.services['libreoffice-sandbox'].mem_limit),
    1536 * 1024 ** 2,
  );
  assert.equal(Number(staging.services.api.mem_limit), 1 * 1024 ** 3);
  assert.equal(
    Number(staging.services['ai-worker'].mem_limit),
    768 * 1024 ** 2,
  );
  assert.equal(Number(staging.services.frontend.mem_limit), 512 * 1024 ** 2);
  assert.equal(
    staging.services.clamav.environment.CLAMD_CONF_ConcurrentDatabaseReload,
    'no',
  );
  // One-shot operator jobs (bootstrap, migrate, storage-bootstrap,
  // admin-setup) complete before the long-running stack starts, so the
  // steady-state envelope excludes them — the same counting the
  // LEX-ARC-001 §5.3 "~18.5 GB" production total applies.
  let total = 0;
  for (const [name, service] of Object.entries(staging.services))
    if (!ONE_SHOT.has(name)) total += Number(service.mem_limit);
  assert.ok(
    total <= 12 * 1024 ** 3,
    `staging total memory ${total} must fit the override envelope`,
  );
  // Staging must not weaken any hardening invariant.
  for (const [name, service] of Object.entries(staging.services)) {
    assert.equal(service.read_only, true, `${name} read_only`);
    assert.deepEqual(service.cap_drop, ['ALL'], `${name} cap_drop`);
  }
});

test('build contexts resolve relative to the infra directory', () => {
  for (const name of ['api', 'frontend', 'postgres', 'libreoffice-sandbox']) {
    const service = prod.services[name];
    assert.ok(service.build, `${name} has a build section`);
    if (name === 'api')
      assert.match(service.build.dockerfile ?? '', /backend\/Dockerfile/u);
    if (name === 'frontend')
      assert.match(service.build.dockerfile ?? '', /frontend\/Dockerfile/u);
  }
});

test('provision-secrets.sh generates a valid 32-byte KEK and least-privilege URLs', () => {
  const target = mkdtempSync(join(tmpdir(), 'lexon-f20-provision-'));
  try {
    execFileSync(
      'sh',
      [join(root, 'infra/backup/provision-secrets.sh'), target],
      {
        stdio: 'pipe',
      },
    );
    const read = (name) =>
      execFileSync('cat', [join(target, name)])
        .toString()
        .trim();
    // DOCUMENT_OBJECT_KEK must be base64 decoding to exactly 32 bytes —
    // readDocumentObjectKeys rejects every other length.
    const kek = read('document_object_kek');
    assert.match(kek, /^[A-Za-z0-9+/]+={0,2}$/u);
    assert.equal(Buffer.from(kek, 'base64').length, 32);
    // The setup URL must use the least-privilege lexon_setup role, never
    // the postgres superuser.
    const setupUrl = read('lexon_setup_database_url');
    assert.ok(
      setupUrl.startsWith('postgresql://lexon_setup:'),
      'setup URL uses the lexon_setup role',
    );
    assert.ok(!setupUrl.includes('postgres:postgres'));
    assert.equal(
      setupUrl,
      `postgresql://lexon_setup:${read('database_setup_password')}@postgres:5432/lexon`,
    );
    // Valkey URLs stay on logical database /0 like compose-environment.mjs.
    for (const name of [
      'valkey_queue_url',
      'valkey_streams_url',
      'valkey_limiter_url',
    ])
      assert.match(read(name), /^redis:\/\/:.+@valkey:6379\/0$/u, name);
    // External credentials are never invented: they are reported as
    // operator-required instead of being filled with garbage values.
    const output = execFileSync('sh', [
      join(root, 'infra/backup/provision-secrets.sh'),
      target,
    ]).toString();
    for (const name of [
      'smtp_url',
      'openrouter_api_key',
      'sentry_dsn',
      'sentry_relay_credentials',
    ])
      assert.ok(
        output.includes(`operator-required: ${name}`) ||
          output.includes(`kept: ${name}`),
        `${name} is operator-required or kept, never fabricated`,
      );
    assert.ok(
      !read('database_app_password').includes('\n'),
      'secrets are single-line',
    );
    assert.equal(
      statSync(join(target, 'database_app_password')).mode & 0o777,
      0o440,
      'secret files are group-readable, never world-readable',
    );
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});
