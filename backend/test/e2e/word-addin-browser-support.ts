import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIST = join(process.cwd(), 'word-add-in/dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function certificate() {
  const directory = mkdtempSync(join(tmpdir(), 'f19-addin-cert-'));
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'cert.pem');
  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1,DNS:localhost',
  ]);
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : port);
    });
  });
}

function readBody(
  request: import('node:http').IncomingMessage,
): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/** Deterministic Linux/browser harness serving the production Webpack output at
 * the exact origin Compose reserves for the add-in, plus an HTTPS reverse proxy
 * to the live Caddy edge. The proxy exists only because the add-in contract
 * requires HTTPS origins; all application behavior still traverses live Lexon
 * frontend/backend services. */
export async function startWordAddinBrowserServers(input: {
  addinHost: string;
  publicUrl: string;
  apiUrl: string;
}) {
  const tls = certificate();
  const [host, requestedPort] = input.addinHost.split(':');
  if (host !== '127.0.0.1') throw new Error('add-in host must be loopback');
  const target = new URL(input.publicUrl);
  const apiTarget = new URL(input.apiUrl);
  const webProxy = createServer(tls, (request, response) => {
    const isApi = request.url?.startsWith('/api/') === true;
    const upstreamTarget = isApi ? apiTarget : target;
    const upstream = httpRequest(
      {
        hostname: upstreamTarget.hostname,
        port: upstreamTarget.port,
        path: request.url,
        method: request.method,
        headers: {
          ...request.headers,
          host: upstreamTarget.host,
          // The harness terminates test TLS at the loopback proxy. Cookie-only
          // web handoff writes must retain the deployment's canonical public
          // origin; bearer machine routes below keep the exact add-in origin
          // for the dedicated CORS/origin gate.
          ...(request.url?.startsWith('/api/word-addin/handoff-tickets') &&
          request.headers.origin
            ? { origin: target.origin, referer: target.origin }
            : {}),
        },
      },
      (upstreamResponse) => {
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(response);
      },
    );
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    request.pipe(upstream);
  });
  const webPort = await listen(webProxy, 0);
  const webOrigin = `https://127.0.0.1:${webPort}`;
  const addin = createServer(tls, async (request, response) => {
    const url = new URL(request.url ?? '/', 'https://127.0.0.1');
    if (url.pathname === '/runtime-config.json') {
      response.writeHead(200, { 'content-type': MIME['.json']! });
      response.end(JSON.stringify({ webOrigin }));
      return;
    }
    if (url.pathname === '/__mock-message') {
      const body = await readBody(request);
      response.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      });
      response.end(JSON.stringify({ message: body.toString('utf8') }));
      return;
    }
    const pathname = url.pathname === '/' ? '/taskpane.html' : url.pathname;
    if (!/^\/[A-Za-z0-9._/-]+$/.test(pathname) || pathname.includes('..')) {
      response.writeHead(404).end();
      return;
    }
    try {
      let bytes = readFileSync(join(DIST, pathname.slice(1)));
      const extension = pathname.slice(pathname.lastIndexOf('.'));
      if (pathname.endsWith('.html'))
        bytes = Buffer.from(
          bytes
            .toString('utf8')
            .replace(/<script[^>]+office\.js[^>]*><\/script>/i, ''),
        );
      response.writeHead(200, {
        'content-type': MIME[extension] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  const addinPort = await listen(addin, Number(requestedPort));
  const addinOrigin = `https://127.0.0.1:${addinPort}`;
  return {
    addinOrigin,
    webOrigin,
    async close() {
      // Chromium holds keep-alive TLS connections open after the final
      // assertion. Node otherwise waits for those idle sockets forever; the
      // harness owns both loopback servers, so force their idle clients closed
      // before awaiting listener shutdown.
      addin.closeAllConnections();
      webProxy.closeAllConnections();
      addin.closeIdleConnections();
      webProxy.closeIdleConnections();
      await Promise.all([
        new Promise((resolve) => addin.close(resolve)),
        new Promise((resolve) => webProxy.close(resolve)),
      ]);
    },
  };
}
