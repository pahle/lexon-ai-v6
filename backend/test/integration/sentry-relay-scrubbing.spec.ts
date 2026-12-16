// F20 task 6 (spec S7): live K1/K2 scrubbing proof against the REAL pinned
// ghcr.io/getsentry/relay:26.11.0 container in managed mode, backed by an
// in-test mock Sentry upstream implementing the relay registration dance
// and project-config protocol, with pii-policy.json as the scrubbing policy.
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  gunzip as gunzipCb,
  inflate as inflateCb,
  brotliDecompress as brotliDecompressCb,
  zstdDecompress as zstdDecompressCb,
} from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  rm,
  mkdir,
  copyFile,
  writeFile,
  readFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const execFile = promisify(execFileCb);
const gunzip = promisify(gunzipCb);
const inflate = promisify(inflateCb);
const brotliDecompress = promisify(brotliDecompressCb);
const zstdDecompress = promisify(zstdDecompressCb);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const PUBLIC_KEY = 'b'.repeat(32);
const PROJECT_ID = 42;

interface CapturedEnvelope {
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function docker(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFile('docker', args, { maxBuffer: 16 * 1024 * 1024 }).then(
    (result) => ({ stdout: result.stdout, stderr: result.stderr }),
    (error) => {
      throw new Error(
        `docker ${args[0]} failed: ${error.stderr ?? error.message}`,
      );
    },
  );
}

test('live relay scrubs K1/K2 canaries before forwarding upstream', async () => {
  const pid = process.pid;
  const name = `lexon-f20-relay-${pid}`;
  const network = `lexon-f20-relay-net-${pid}`;
  const scratch = await mkdtemp(join(tmpdir(), 'lexon-relay-'));
  const captured: CapturedEnvelope[] = [];
  const configRequests: unknown[] = [];
  let upstream: Server | undefined;
  let containerStarted = false;
  try {
    // Mock Sentry upstream: registration echo, project configs built from
    // infra/sentry-relay/pii-policy.json, and the envelope capture sink.
    const policy = JSON.parse(
      String(
        await import('node:fs/promises').then((fs) =>
          fs.readFile(join(ROOT, 'infra/sentry-relay/pii-policy.json'), 'utf8'),
        ),
      ),
    ) as { datascrubbingSettings: object; piiConfig: object };
    upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const url = req.url ?? '';
        if (url.startsWith('/api/0/relays/register/challenge/')) {
          // The upstream owns the challenge: Relay sends only its
          // identity, the upstream mints a token, and Relay proves key
          // possession by signing it back to register/response.
          const parsed = JSON.parse(body.toString('utf8')) as {
            relay_id: string;
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({ token: randomUUID(), relay_id: parsed.relay_id }),
          );
          return;
        }
        if (url.startsWith('/api/0/relays/register/response/')) {
          const parsed = JSON.parse(body.toString('utf8')) as {
            relay_id: string;
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ relay_id: parsed.relay_id }));
          return;
        }
        if (url.startsWith('/api/0/relays/projectconfigs/')) {
          configRequests.push(JSON.parse(body.toString('utf8')));
          const projectConfig = {
            disabled: false,
            slug: 'lexon-test',
            lastFetch: new Date().toISOString(),
            lastChange: new Date().toISOString(),
            rev: '1',
            publicKeys: [
              { publicKey: PUBLIC_KEY, numericId: PROJECT_ID, isEnabled: true },
            ],
            config: {
              trustedRelays: [],
              allowedDomains: ['*'],
              piiConfig: policy.piiConfig,
              datascrubbingSettings: policy.datascrubbingSettings,
            },
            datascrubbingSettings: policy.datascrubbingSettings,
            organizationId: 1,
            projectId: PROJECT_ID,
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              configs: { [PUBLIC_KEY]: projectConfig },
              pending: [],
              global: {},
            }),
          );
          return;
        }
        if (/^\/api\/\d+\/envelope\//.test(url)) {
          captured.push({ headers: req.headers, body });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{"id":"deadbeef"}');
          return;
        }
        res.writeHead(404).end('{}');
      });
    });
    await new Promise<void>((resolve) =>
      upstream!.listen(0, '0.0.0.0', resolve),
    );
    const upstreamPort = (upstream.address() as AddressInfo).port;

    // Relay container with writable .relay dir (credentials generated
    // on first boot) and the shipped managed-mode config.
    await mkdir(join(scratch, '.relay'), { recursive: true });
    await docker(['network', 'create', network]);
    const imagesEnv = await readFile(
      join(ROOT, 'config/container-images.env'),
      'utf8',
    );
    const image = imagesEnv.match(/^SENTRY_RELAY_IMAGE=(.+)$/m)?.[1]?.trim();
    if (!image) throw new Error('SENTRY_RELAY_IMAGE pin missing');

    // Managed mode refuses to boot without credentials. Generate the
    // keypair via --stdout and place credentials.json ourselves — the
    // container's default config path is unreliable across volumes.
    const generated = await docker([
      'run',
      '--rm',
      image,
      'credentials',
      'generate',
      '--stdout',
    ]);
    await writeFile(
      join(scratch, '.relay', 'credentials.json'),
      generated.stdout.trim(),
      { mode: 0o644 },
    );
    const upstreamUrl = `http://host.docker.internal:${upstreamPort}`;
    await copyFile(
      join(ROOT, 'infra/sentry-relay/config.yml'),
      join(scratch, '.relay', 'config.yml'),
    );
    await docker([
      'run',
      '-d',
      '--name',
      name,
      '--network',
      network,
      '--add-host',
      'host.docker.internal:host-gateway',
      '-p',
      '127.0.0.1:0:3000',
      '-e',
      `SENTRY_UPSTREAM_URL=${upstreamUrl}`,
      '-v',
      `${join(scratch, '.relay')}:/work/.relay`,
      image,
    ]);
    containerStarted = true;
    const portLine = (await docker(['port', name, '3000/tcp'])).stdout.trim();
    const relayPort = portLine.split(':').pop()!;

    // Wait for relay readiness: registration + listening.
    const deadline = Date.now() + 60000;
    let ready = false;
    while (Date.now() < deadline && !ready) {
      try {
        const health = await fetch(
          `http://127.0.0.1:${relayPort}/api/relay/healthcheck/ready/`,
          { signal: AbortSignal.timeout(2000) },
        );
        ready = health.ok;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    if (!ready) {
      const logs = await docker(['logs', name]).catch(() => ({
        stdout: '',
        stderr: 'no logs',
      }));
      throw new Error(`relay never became ready: ${logs.stderr.slice(-800)}`);
    }

    // Real envelope loaded with synthetic K1/K2 canaries.
    const canaries = [
      'K1_PROMPT_SECRET',
      'K1_DOC_CONFIDENTIAL',
      'sk-live-secret-1234',
      'supersecretcookie',
      'counsel@lawfirm.id',
      // F11 S16: web research queries/URLs never reach error reports.
      'WEBQUERY_CANARY uu pdp pasal 26 sanksi',
      'https://peraturan.go.id/WEBURL_CANARY/uu-27-2022',
      // F12 S16: subagent tasks/briefs never reach error reports.
      'SUBAGENT_TASK_CANARY compare hidden termination clauses',
      'SUBAGENT_BRIEF_CANARY confidential partial finding',
    ];
    const event = {
      event_id: 'a'.repeat(32),
      message: 'prompt: K1_PROMPT_SECRET',
      extra: {
        prompt: 'K1_PROMPT_SECRET',
        documentText: 'K1_DOC_CONFIDENTIAL',
        authorization: 'Bearer sk-live-secret-1234',
        cookie: 'session=supersecretcookie',
        email: 'counsel@lawfirm.id',
        // F11 S16: web research traffic must never reach error reports.
        webSearchQuery: 'WEBQUERY_CANARY uu pdp pasal 26 sanksi',
        webPageUrl: 'https://peraturan.go.id/WEBURL_CANARY/uu-27-2022',
        subagentTask: 'SUBAGENT_TASK_CANARY compare hidden termination clauses',
        subagentBrief: 'SUBAGENT_BRIEF_CANARY confidential partial finding',
      },
      request: {
        headers: {
          authorization: 'Bearer sk-live-secret-1234',
          cookie: 'session=supersecretcookie',
        },
      },
      user: { email: 'counsel@lawfirm.id' },
    };
    const dsn = `http://${PUBLIC_KEY}@127.0.0.1:${relayPort}/${PROJECT_ID}`;
    const envelope =
      `${JSON.stringify({ dsn, event_id: event.event_id })}\n` +
      `${JSON.stringify({ type: 'event', content_type: 'application/json' })}\n` +
      `${JSON.stringify(event)}\n`;
    // Configs are cached lazily — retry until Relay accepts.
    let accepted = false;
    for (let attempt = 0; attempt < 20 && !accepted; attempt++) {
      const response = await fetch(
        `http://127.0.0.1:${relayPort}/api/${PROJECT_ID}/envelope/`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope' },
          body: envelope,
        },
      );
      if (response.status === 200) accepted = true;
      else await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    expect(accepted).toBe(true);

    // Wait for the scrubbed envelope to reach the upstream capture sink.
    const captureDeadline = Date.now() + 30000;
    while (captured.length === 0 && Date.now() < captureDeadline)
      await new Promise((resolve) => setTimeout(resolve, 500));
    expect(captured.length).toBeGreaterThan(0);
    // Relay forwards upstream compressed — decompress before asserting,
    // or the negative canary scan would be vacuous over scrambled bytes.
    const encoding = String(
      captured[0]!.headers['content-encoding'] ?? '',
    ).toLowerCase();
    let rawBody = captured[0]!.body;
    if (encoding === 'gzip') rawBody = await gunzip(rawBody);
    else if (encoding === 'deflate') rawBody = await inflate(rawBody);
    else if (encoding === 'br') rawBody = await brotliDecompress(rawBody);
    else if (encoding === 'zstd') rawBody = await zstdDecompress(rawBody);
    const upstreamPayload = rawBody.toString('utf8');
    for (const canary of canaries)
      expect(upstreamPayload).not.toContain(canary);
    // The envelope itself must still arrive structurally intact.
    expect(upstreamPayload).toContain(event.event_id);
  } finally {
    if (containerStarted)
      await docker(['rm', '-f', name]).catch(() => undefined);
    await docker(['network', 'rm', network]).catch(() => undefined);
    if (upstream)
      await new Promise<void>((resolve) => upstream!.close(() => resolve()));
    await rm(scratch, { recursive: true, force: true });
    // Verify zero leftovers.
    const leftovers = await docker([
      'ps',
      '-aq',
      '--filter',
      `name=lexon-f20-relay-${pid}`,
    ]).catch(() => ({ stdout: 'x', stderr: '' }));
    expect(leftovers.stdout.trim()).toBe('');
  }
}, 180000);
