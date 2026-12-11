// F20 task 2 — live production Caddy & network-isolation proof. Boots an
// isolated, lightweight topology mirroring infra/compose.prod.yml networks
// (ingress non-internal; edge/s3-edge/core/sandbox internal) with the real
// pinned Caddy running infra/Caddyfile.prod, stub api/frontend nodes, real
// pinned SeaweedFS and Valkey, and probe containers. Everything runs under
// COMPOSE_PROJECT_NAME=lexon-f20-netiso-<pid> with strict finally teardown.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readContainerImages } from '../../../scripts/container-images.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const images = readContainerImages(join(root, 'config/container-images.env'));
const project = `lexon-f20-netiso-${process.pid}`;
const directory = mkdtempSync(join(tmpdir(), 'lexon-f20-netiso-'));

function docker(
  args: string[],
  timeoutMs = 60_000,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile(
      'docker',
      args,
      { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error
          ? ((error as unknown as { code?: number }).code ?? 1)
          : 0;
        resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
      },
    );
  });
}

function compose(
  args: string[],
  timeoutMs = 120_000,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return docker(
    [
      'compose',
      '--project-name',
      project,
      '--file',
      join(directory, 'compose.netiso.yml'),
      ...args,
    ],
    timeoutMs,
  );
}

function curl(
  args: string[],
  timeoutMs = 20_000,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile(
      'curl',
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error
          ? ((error as unknown as { code?: number }).code ?? 1)
          : 0;
        resolve({ stdout, stderr, code });
      },
    );
  });
}

let httpsPort = 0;
const resolveApp = (host: string) => [
  `--resolve`,
  `${host}:${httpsPort}:127.0.0.1`,
];
const url = (host: string, path: string) =>
  `https://${host}:${httpsPort}${path}`;

const STUB = `import http from 'node:http';
const mode = process.env.STUB_MODE;
http
  .createServer((req, res) => {
    if (mode === 'api' && req.url === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (mode === 'api' && req.url?.startsWith('/api/stream')) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });
      res.write('data: first\\n\\n');
      let n = 0;
      const timer = setInterval(() => {
        n += 1;
        res.write('data: tick' + n + '\\n\\n');
        if (n >= 40) {
          clearInterval(timer);
          res.end();
        }
      }, 250);
      req.on('close', () => clearInterval(timer));
      return;
    }
    if (mode === 'frontend') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('frontend-ok');
      return;
    }
    res.writeHead(404);
    res.end('not-found');
  })
  .listen(mode === 'api' ? 3001 : 3000, '0.0.0.0');
`;

function composeFile(): string {
  return `networks:
  ingress:
    internal: false
  edge:
    internal: true
  s3-edge:
    internal: true
  core:
    internal: true
  sandbox:
    internal: true
services:
  api:
    image: ${images.node}
    user: '1000:1000'
    command: [node, /stub/server.mjs]
    environment:
      STUB_MODE: api
    volumes:
      - ${directory}/stub:/stub:ro
    networks: [edge, core]
  frontend:
    image: ${images.node}
    user: '1000:1000'
    command: [node, /stub/server.mjs]
    environment:
      STUB_MODE: frontend
    volumes:
      - ${directory}/stub:/stub:ro
    networks: [edge]
  seaweedfs:
    image: ${images.seaweedfs}
    command: [server, -s3, -dir=/data, -ip=seaweedfs, -ip.bind=0.0.0.0]
    networks: [core, s3-edge]
  valkey:
    image: ${images.valkey}
    networks: [core]
  probe-edge:
    image: ${images.node}
    command: [node, -e, 'setInterval(()=>{},1000)']
    networks: [edge]
  probe-sandbox:
    image: ${images.node}
    command: [node, -e, 'setInterval(()=>{},1000)']
    networks: [sandbox]
  probe-core-sandbox:
    image: ${images.node}
    command: [node, -e, 'setInterval(()=>{},1000)']
    networks: [core, sandbox]
  caddy:
    image: ${images.caddy}
    user: '1000:1000'
    command: [caddy, run, --config, /etc/caddy/Caddyfile, --adapter, caddyfile]
    environment:
      LEXON_APP_HOST: app.test
      LEXON_S3_HOST: s3.test
      LEXON_ADDIN_HOST: addin.test
      LEXON_APP_ORIGIN: https://app.test
      LEXON_CADDY_TLS_DIRECTIVE: tls internal
    volumes:
      - ${root}infra/Caddyfile.prod:/etc/caddy/Caddyfile:ro
      - ${directory}/addin:/srv/word-add-in:ro
    tmpfs:
      - /data:rw,nosuid,nodev,noexec,size=32m,uid=1000,gid=1000,mode=0700
      - /config:rw,nosuid,nodev,noexec,size=16m,uid=1000,gid=1000,mode=0700
    ports:
      - '127.0.0.1::8443'
    networks: [ingress, edge, s3-edge]
    depends_on:
      - api
      - frontend
      - seaweedfs
`;
}

beforeAll(async () => {
  mkdirSync(join(directory, 'stub'), { recursive: true });
  mkdirSync(join(directory, 'addin'), { recursive: true });
  writeFileSync(join(directory, 'stub/server.mjs'), STUB);
  writeFileSync(
    join(directory, 'addin/manifest.xml'),
    '<?xml version="1.0"?><OfficeApp/>',
  );
  writeFileSync(join(directory, 'compose.netiso.yml'), composeFile());
  const up = await compose(['up', '-d', '--wait'], 240_000);
  if (up.code !== 0)
    throw new Error(`compose up failed: ${up.stderr}\n${up.stdout}`);
  const portProbe = await compose(['port', 'caddy', '8443']);
  const match = /:(\d+)\s*$/.exec(portProbe.stdout);
  if (!match) throw new Error(`no published caddy port: ${portProbe.stdout}`);
  httpsPort = Number(match[1] as string);
  // Wait until the internal CA has issued the site certificates and the
  // proxies answer before any assertion runs.
  const deadline = Date.now() + 60_000;
  for (;;) {
    const probe = await curl([
      '-sk',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      '--max-time',
      '5',
      ...resolveApp('app.test'),
      url('app.test', '/api/health'),
    ]);
    if (probe.stdout.trim() === '200') break;
    if (Date.now() > deadline)
      throw new Error(
        `caddy never became ready: ${probe.stdout} ${probe.stderr}`,
      );
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
  }
}, 300_000);

afterAll(async () => {
  await compose(['down', '-v', '--remove-orphans'], 120_000);
  rmSync(directory, { recursive: true, force: true });
}, 180_000);

test('caddy validate accepts infra/Caddyfile.prod', async () => {
  for (const tls of ['tls internal', '']) {
    const result = await docker([
      'run',
      '--rm',
      '-v',
      `${root}infra/Caddyfile.prod:/etc/caddy/Caddyfile:ro`,
      '-e',
      'LEXON_APP_HOST=app.test',
      '-e',
      'LEXON_S3_HOST=s3.test',
      '-e',
      'LEXON_ADDIN_HOST=addin.test',
      '-e',
      'LEXON_APP_ORIGIN=https://app.test',
      '-e',
      `LEXON_CADDY_TLS_DIRECTIVE=${tls}`,
      images.caddy,
      'caddy',
      'validate',
      '--config',
      '/etc/caddy/Caddyfile',
      '--adapter',
      'caddyfile',
    ]);
    expect(
      result.code,
      `validate (tls="${tls}") failed: ${result.stderr} ${result.stdout}`,
    ).toBe(0);
    expect(result.stdout + result.stderr).toMatch(/valid/i);
  }
}, 60_000);

test('app host proxies / to frontend with all security headers and no server header', async () => {
  const response = await curl([
    '-sk',
    '-D',
    '-',
    '-o',
    '/dev/null',
    ...resolveApp('app.test'),
    url('app.test', '/'),
  ]);
  expect(response.code).toBe(0);
  const headers = response.stdout.toLowerCase();
  expect(headers).toContain('200');
  expect(headers).toContain(
    'strict-transport-security: max-age=31536000; includesubdomains',
  );
  expect(headers).toContain('x-content-type-options: nosniff');
  expect(headers).toContain('referrer-policy: strict-origin-when-cross-origin');
  expect(headers).toContain(
    'permissions-policy: camera=(), microphone=(), geolocation=(), interest-cohort=()',
  );
  expect(headers).toContain('x-frame-options: sameorigin');
  expect(headers).toContain("content-security-policy: frame-ancestors 'self'");
  expect(headers).not.toContain('\nserver:');
  expect(headers).not.toMatch(/^server:/m);
}, 60_000);

test('app host proxies /api/health to the api', async () => {
  const response = await curl([
    '-sk',
    ...resolveApp('app.test'),
    url('app.test', '/api/health'),
  ]);
  expect(response.stdout).toBe('{"ok":true}');
}, 60_000);

test('SSE chunks flush incrementally without buffering', async () => {
  const started = Date.now();
  const child: ChildProcess = spawn(
    'curl',
    ['-skN', ...resolveApp('app.test'), url('app.test', '/api/stream')],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  try {
    const firstChunkAt = await new Promise<number>((resolvePromise, reject) => {
      let buffer = '';
      const timer = setTimeout(
        () => reject(new Error('no SSE chunk within 3s (buffered?)')),
        3000,
      );
      child.stdout?.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        if (buffer.includes('data: first')) {
          clearTimeout(timer);
          resolvePromise(Date.now());
        }
      });
      child.on('exit', () => {
        clearTimeout(timer);
        reject(new Error(`curl exited before first chunk: ${buffer}`));
      });
    });
    // flush_interval -1: the first bytes arrive immediately even though the
    // upstream stream stays open (40 ticks x 250ms ~ 10s total).
    expect(firstChunkAt - started).toBeLessThan(2500);
    expect(child.exitCode).toBeNull();
  } finally {
    child.kill('SIGKILL');
  }
}, 30_000);

test('s3 host preflight allows only the app origin', async () => {
  const allowed = await curl([
    '-sk',
    '-X',
    'OPTIONS',
    '-H',
    'Origin: https://app.test',
    '-H',
    'Access-Control-Request-Method: PUT',
    '-D',
    '-',
    '-o',
    '/dev/null',
    ...resolveApp('s3.test'),
    url('s3.test', '/bucket/object'),
  ]);
  const headers = allowed.stdout.toLowerCase();
  expect(headers).toContain('204');
  expect(headers).toContain('access-control-allow-origin: https://app.test');
  expect(headers).toContain('access-control-allow-methods: put, options');
  expect(headers).toContain('access-control-max-age: 300');

  const foreign = await curl([
    '-sk',
    '-X',
    'OPTIONS',
    '-H',
    'Origin: https://evil.example.com',
    '-H',
    'Access-Control-Request-Method: PUT',
    '-D',
    '-',
    '-o',
    '/dev/null',
    ...resolveApp('s3.test'),
    url('s3.test', '/bucket/object'),
  ]);
  const foreignHeaders = foreign.stdout.toLowerCase();
  expect(foreignHeaders).not.toContain('access-control-allow-origin');
}, 60_000);

test('s3 host data-plane sets ACAO only for the app origin', async () => {
  for (const [origin, expectAcao] of [
    ['https://app.test', true],
    ['https://evil.example.com', false],
  ] as const) {
    const response = await curl([
      '-sk',
      '-X',
      'PUT',
      '-H',
      `Origin: ${origin}`,
      '--data-binary',
      'x',
      '-D',
      '-',
      '-o',
      '/dev/null',
      ...resolveApp('s3.test'),
      url('s3.test', '/bucket/object'),
    ]);
    const headers = response.stdout.toLowerCase();
    if (expectAcao)
      expect(headers).toContain(
        'access-control-allow-origin: https://app.test',
      );
    else expect(headers).not.toContain('access-control-allow-origin');
    // The upstream wildcard ACAO must never survive the proxy either way.
    expect(headers).not.toContain('access-control-allow-origin: *');
  }
}, 60_000);

test('master, filer and admin paths are rejected with 403', async () => {
  for (const path of ['/cluster/status', '/dir/status', '/admin']) {
    const response = await curl([
      '-sk',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      ...resolveApp('s3.test'),
      url('s3.test', path),
    ]);
    expect(response.stdout.trim(), path).toBe('403');
  }
}, 60_000);

test('addin host serves static files with security headers', async () => {
  const response = await curl([
    '-sk',
    '-D',
    '-',
    ...resolveApp('addin.test'),
    url('addin.test', '/manifest.xml'),
  ]);
  expect(response.stdout).toContain('<OfficeApp/>');
  const headers = response.stdout.toLowerCase();
  expect(headers).toContain('200');
  expect(headers).toContain('strict-transport-security:');
  expect(headers).toContain('x-content-type-options: nosniff');
  expect(headers).toContain('referrer-policy: strict-origin-when-cross-origin');
  expect(headers).toContain('content-security-policy:');
  expect(headers).toContain('appsforoffice.microsoft.com');
  expect(headers).not.toMatch(/^server:/m);
}, 60_000);

test('unknown telemetry hosts do not route anywhere', async () => {
  for (const host of ['otel.test', 'relay.test']) {
    const response = await curl([
      '-sk',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      '--max-time',
      '8',
      ...resolveApp(host),
      url(host, '/'),
    ]);
    // Fail closed: no successful response can ever come back for a host that
    // has no site block — the handshake or the request must fail.
    expect(response.stdout.trim()).not.toBe('200');
  }
  // And no path on the app host reaches a collector or relay either: unknown
  // paths fall through to the frontend only.
  const response = await curl([
    '-sk',
    ...resolveApp('app.test'),
    url('app.test', '/v1/traces'),
  ]);
  expect(response.stdout).toBe('frontend-ok');
}, 60_000);

async function tcpProbe(
  probe: string,
  host: string,
  port: number,
): Promise<string> {
  const script =
    "const net=require('net');" +
    `const s=net.connect(${port},'${host}');` +
    's.setTimeout(4000);' +
    "s.on('connect',()=>{console.log('TCP_CONNECTED');process.exit(0)});" +
    "s.on('timeout',()=>{s.destroy();process.exit(1)});" +
    "s.on('error',()=>{process.exit(1)});";
  const result = await compose(['exec', '-T', probe, 'node', '-e', script]);
  return `${result.stdout}${result.code}`;
}

test('edge probe cannot reach core services or the internet', async () => {
  for (const [host, port] of [
    ['valkey', 6379],
    ['seaweedfs', 8333],
    ['1.1.1.1', 443],
  ] as const) {
    const outcome = await tcpProbe('probe-edge', host, port);
    expect(outcome, `edge -> ${host}:${port} must not connect`).not.toContain(
      'TCP_CONNECTED',
    );
  }
  // Positive control inside the same network: the frontend is reachable.
  const control = await tcpProbe('probe-edge', 'frontend', 3000);
  expect(control).toContain('TCP_CONNECTED');
}, 120_000);

test('sandbox probes cannot reach the internet', async () => {
  for (const probe of ['probe-sandbox', 'probe-core-sandbox']) {
    const outcome = await tcpProbe(probe, '1.1.1.1', 443);
    expect(outcome, `${probe} -> internet must not connect`).not.toContain(
      'TCP_CONNECTED',
    );
  }
  // Positive control: core+sandbox probe can still reach core services.
  const control = await tcpProbe('probe-core-sandbox', 'valkey', 6379);
  expect(control).toContain('TCP_CONNECTED');
}, 120_000);
