// F7.1 task 5 — LibreOffice sandbox proof. This file boots the real Compose
// service on a disposable lexon-e2e-* project: the no-network boundary is
// proved from inside the container, then the reviewer-ruled HTTP wrapper
// contract is exercised through the test-only loopback ingress in
// compose.libreoffice-sandbox.yml. The legacy-DOC fixture is generated with
// the pinned LibreOffice inside the sandbox itself, so no binary fixture or
// host office installation is needed.
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createServer, connect } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { composeEnvironment } from '../../../scripts/compose-environment.mjs';
import { extractPdfContent } from '../../src/modules/documents/pipeline/extract-stage.js';

const root = new URL('../../../', import.meta.url).pathname;
const composeFiles = [
  `${root}docker-compose.yml`,
  `${root}backend/test/integration/compose.libreoffice-sandbox.yml`,
];
const maxBodyBytes = 50 * 1024 * 1024;
const ole2Magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

let project = '';
let composeEnv: Record<string, string> = {};
let composeDirectory = '';
let hostPort = 0;
let sandboxContainer = '';
let smallDoc: Buffer = Buffer.alloc(0);

function docker(
  args: string[],
  {
    env,
    timeoutMs = 30_000,
  }: { env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'docker',
      args,
      {
        env: { ...process.env, ...env },
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `docker ${args[0] ?? ''} failed: ${stderr.trim() || error.message}`,
            ),
          );
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

function compose(args: string[], timeoutMs = 30_000): Promise<string> {
  return docker(
    [
      'compose',
      '--project-name',
      project,
      ...composeFiles.flatMap((file) => ['--file', file]),
      ...args,
    ],
    { env: composeEnv, timeoutMs },
  );
}

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No loopback port available');
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return address.port;
}

async function containerId(service: string): Promise<string> {
  const id = await docker([
    'ps',
    '-a',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--filter',
    `label=com.docker.compose.service=${service}`,
    '--format',
    '{{.ID}}',
  ]);
  if (!/^[a-f0-9]{12,64}$/u.test(id))
    throw new Error(`Missing or ambiguous Compose service: ${service}`);
  return id;
}

async function waitForConversionProcess(): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      await docker(['exec', sandboxContainer, 'pgrep', '-f', 'soffice.bin']);
      return;
    } catch {
      // The conversion process has not been spawned yet.
    }
    if (Date.now() >= deadline)
      throw new Error('Timed out waiting for the occupying soffice process');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function xmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function makeDocx(
  paragraphs: ReadonlyArray<{
    font: string;
    text: string;
    pageBreakAfter?: boolean;
  }>,
): Uint8Array {
  const body = paragraphs
    .map(
      ({ font, text, pageBreakAfter }) =>
        `<w:p><w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${xmlEscape(text)}</w:t></w:r>${
          pageBreakAfter ? '<w:r><w:br w:type="page"/></w:r>' : ''
        }</w:p>`,
    )
    .join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(documentXml),
    },
    { level: 6 },
  );
}

function fontSmokeDocx(): Uint8Array {
  return makeDocx([
    { font: 'Calibri', text: 'Calibri conversion smoke proves extraction.' },
    { font: 'Cambria', text: 'Cambria conversion smoke proves extraction.' },
  ]);
}

function hugeHangingDocx(): Uint8Array {
  // Twenty thousand mostly empty pages remain small on the wire after ZIP
  // compression, but their layout cost grows far beyond the four-second test
  // kill timeout. A 1,000-page version of this fixture converted successfully
  // in about half a second on the development host, so it did not exercise the
  // timeout path at all.
  return makeDocx(
    Array.from({ length: 20_000 }, (_, index) => ({
      font: 'Calibri',
      text: `Hang fixture page ${index + 1}: bounded conversion input.`,
      pageBreakAfter: true,
    })),
  );
}

async function generateLegacyDoc(container: string): Promise<Buffer> {
  const seed = Buffer.from(fontSmokeDocx());
  await docker([
    'exec',
    container,
    'python3',
    '-c',
    `import base64;open('/work/seed.docx','wb').write(base64.b64decode('${seed.toString('base64')}'))`,
  ]);
  await docker(
    [
      'exec',
      container,
      'soffice',
      '--headless',
      '--nologo',
      '--norestore',
      '-env:UserInstallation=file:///work/fixture-profile',
      '--convert-to',
      'doc',
      '--outdir',
      '/work',
      '/work/seed.docx',
    ],
    { timeoutMs: 60_000 },
  );
  const encoded = await docker([
    'exec',
    container,
    'python3',
    '-c',
    "import base64;print(base64.b64encode(open('/work/seed.doc','rb').read()).decode())",
  ]);
  await docker([
    'exec',
    container,
    'python3',
    '-c',
    "import os,shutil;os.remove('/work/seed.docx');os.remove('/work/seed.doc');shutil.rmtree('/work/fixture-profile',ignore_errors=True)",
  ]);
  const bytes = Buffer.from(encoded, 'base64');
  if (!ole2Magic.every((byte, index) => bytes[index] === byte))
    throw new Error('Generated legacy DOC fixture is not an OLE2 document');
  return bytes;
}

interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

function rawHttpRequest(input: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  headers?: string[];
  body?: Uint8Array;
  timeoutMs?: number;
}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: input.port });
    const chunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      fail(new Error('sandbox HTTP response timeout'));
    }, input.timeoutMs ?? 25_000);
    function fail(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    }
    socket.once('connect', () => {
      socket.write(
        [
          `${input.method} ${input.path} HTTP/1.1`,
          'host: 127.0.0.1',
          'connection: close',
          ...(input.headers ?? []),
          '',
          '',
        ].join('\r\n'),
      );
      if (input.body) socket.write(Buffer.from(input.body));
      socket.end();
    });
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.once('error', fail);
    socket.once('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const response = Buffer.concat(chunks);
      const delimiter = response.indexOf('\r\n\r\n');
      if (delimiter === -1) {
        reject(new Error('sandbox HTTP response missing header terminator'));
        return;
      }
      const head = response.subarray(0, delimiter).toString('latin1');
      const [statusLine, ...headerLines] = head.split('\r\n');
      const status = Number(statusLine?.split(' ')[1]);
      if (!Number.isInteger(status)) {
        reject(new Error('sandbox HTTP response missing status'));
        return;
      }
      const headers: Record<string, string> = {};
      for (const line of headerLines) {
        const colon = line.indexOf(':');
        if (colon > 0)
          headers[line.slice(0, colon).toLowerCase()] = line
            .slice(colon + 1)
            .trim();
      }
      resolve({
        status,
        headers,
        body: response.subarray(delimiter + 4),
      });
    });
  });
}

function postConvert(
  body: Uint8Array,
  options: { contentLength?: number | null; timeoutMs?: number } = {},
): Promise<RawResponse> {
  const contentLength =
    options.contentLength === undefined
      ? body.byteLength
      : options.contentLength;
  return rawHttpRequest({
    port: hostPort,
    method: 'POST',
    path: '/convert',
    headers: [
      'content-type: application/octet-stream',
      ...(contentLength === null
        ? []
        : [`content-length: ${String(contentLength)}`]),
    ],
    body,
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
  });
}

beforeAll(async () => {
  project = `lexon-e2e-${randomBytes(8).toString('hex')}`;
  composeDirectory = await mkdtemp(join(tmpdir(), 'lexon-lo-sandbox-'));
  hostPort = await freePort();
  const secret = () => randomBytes(24).toString('hex');
  composeEnv = await composeEnvironment(
    {
      ...process.env,
      POSTGRES_ADMIN_PASSWORD: secret(),
      DATABASE_MIGRATOR_PASSWORD: secret(),
      DATABASE_APP_PASSWORD: secret(),
      DATABASE_AUTH_PASSWORD: secret(),
      DATABASE_SETUP_PASSWORD: secret(),
      AUTH_SECRET: secret(),
      AUTH_AUDIT_HMAC_SECRET: secret(),
      SMTP_URL: 'smtp://127.0.0.1:2525',
      SMTP_FROM: 'lexon@example.test',
      VALKEY_PASSWORD: secret(),
      S3_ACCESS_KEY: secret(),
      S3_SECRET_KEY: secret(),
      S3_BUCKET: 'lexon-sandbox-test',
      DOCUMENT_OBJECT_KEK: randomBytes(32).toString('base64'),
      EDGE_SUBNET: `10.${200 + (parseInt(project.slice(-2), 16) % 50)}.${parseInt(project.slice(-4, -2), 16)}.0/24`,
      LIBREOFFICE_SANDBOX_PROXY_PATH: `${root}backend/test/integration/libreoffice-sandbox-proxy.mjs`,
      LIBREOFFICE_SANDBOX_TEST_HOST_PORT: String(hostPort),
    },
    composeDirectory,
  );
  await compose(['config', '--quiet']);
  await compose(['build', 'libreoffice-sandbox'], 600_000);
  await compose(
    [
      'up',
      '--detach',
      '--wait',
      '--wait-timeout',
      '180',
      'libreoffice-sandbox',
      'libreoffice-sandbox-client',
      'clamav',
    ],
    240_000,
  );
  sandboxContainer = await containerId('libreoffice-sandbox');
  smallDoc = await generateLegacyDoc(sandboxContainer);
}, 900_000);

afterAll(async () => {
  try {
    if (project)
      await compose(
        ['down', '--volumes', '--remove-orphans', '--timeout', '12'],
        60_000,
      );
  } finally {
    if (composeDirectory)
      await rm(composeDirectory, { recursive: true, force: true });
  }
}, 90_000);

test('the sandbox has no external IP or DNS egress while sandbox peers resolve', async () => {
  const networks = JSON.parse(
    await docker([
      'inspect',
      '--format',
      '{{json .NetworkSettings.Networks}}',
      sandboxContainer,
    ]),
  ) as Record<string, unknown>;
  expect(Object.keys(networks)).toEqual([`${project}_sandbox`]);

  // A successful external connection makes the probe exit 1; only connection
  // failure exits 0. 1.1.1.1 is a real public IP, so success here would be
  // positive proof of egress rather than an ambiguous DNS failure.
  await docker([
    'exec',
    sandboxContainer,
    'python3',
    '-c',
    "import socket,sys;s=socket.socket();s.settimeout(2)\ntry:\n s.connect(('1.1.1.1',443))\nexcept OSError:\n sys.exit(0)\nsys.exit(1)",
  ]);
  await docker([
    'exec',
    sandboxContainer,
    'python3',
    '-c',
    "import socket,sys\ntry:\n socket.getaddrinfo('example.com',443)\nexcept OSError:\n sys.exit(0)\nsys.exit(1)",
  ]);
  await docker([
    'exec',
    sandboxContainer,
    'python3',
    '-c',
    "import socket;socket.getaddrinfo('clamav',3310)",
  ]);
});

test('POST /convert converts valid legacy DOC bytes to PDF bytes', async () => {
  expect(ole2Magic.every((byte, index) => smallDoc[index] === byte)).toBe(true);
  const response = await postConvert(smallDoc);
  expect(response.status).toBe(200);
  expect(response.headers['content-type']).toBe('application/pdf');
  expect(response.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
});

test('POST /convert rejects missing and oversized Content-Length headers', async () => {
  const missing = await postConvert(fontSmokeDocx(), { contentLength: null });
  expect(missing.status).toBe(411);

  const oversized = await postConvert(new Uint8Array(0), {
    contentLength: maxBodyBytes + 1,
  });
  expect(oversized.status).toBe(413);
});

test('GET /health answers 200 without consuming a conversion slot', async () => {
  const response = await rawHttpRequest({
    port: hostPort,
    method: 'GET',
    path: '/health',
  });
  expect(response.status).toBe(200);
});

test('a conversion beyond the concurrency limit gets a bounded-wait 503', async () => {
  // Starting both sockets together races header delivery through the test
  // proxy: the small request can win the only slot before the large occupying
  // request is even read. Wait until soffice exists, which proves the first
  // request has acquired the slot and spawned its conversion.
  const occupying = postConvert(hugeHangingDocx(), { timeoutMs: 25_000 });
  void occupying.catch(() => undefined);
  await waitForConversionProcess();

  const queued = await postConvert(fontSmokeDocx());
  expect(queued.status).toBe(503);
  expect(JSON.parse(queued.body.toString('utf8'))).toMatchObject({
    status: 'busy',
  });

  const occupyingResponse = await occupying;
  expect(occupyingResponse.status).toBe(504);
});

test('DOCX with Calibri and Cambria converts with metric font substitution and extractable text', async () => {
  const response = await postConvert(fontSmokeDocx());
  expect(response.status).toBe(200);
  expect(response.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const pdfText = response.body.toString('latin1');
  expect(pdfText).toContain('Carlito');
  expect(pdfText).toContain('Caladea');
  const extraction = await extractPdfContent(new Uint8Array(response.body));
  const extracted = extraction.pages
    .flatMap((page) => page.items.map((item) => item.str))
    .join(' ');
  expect(extracted).toContain('Calibri conversion smoke');
  expect(extracted).toContain('Cambria conversion smoke');
});

test('a hanging conversion is killed with a distinct timeout and the next conversion succeeds', async () => {
  const hung = await postConvert(hugeHangingDocx(), { timeoutMs: 25_000 });
  expect(hung.status).toBe(504);
  expect(JSON.parse(hung.body.toString('utf8'))).toMatchObject({
    status: 'timeout',
  });

  const recovered = await postConvert(fontSmokeDocx());
  expect(recovered.status).toBe(200);
  expect(recovered.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
});
