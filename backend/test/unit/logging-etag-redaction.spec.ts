import { expect, it } from 'vitest';
import { createLoggingOptions } from '../../src/infrastructure/telemetry/logging.js';

// F4.4 hardening (spec §5 item 15): conditional-request headers carry no
// secrets, but their values are per-tenant fingerprints — the redact list must
// cover them should the serializers ever emit headers.
it('request and response validator headers are on the redact list', () => {
  const { pinoHttp } = createLoggingOptions('api');
  const paths = pinoHttp.redact;
  const list = Array.isArray(paths)
    ? paths
    : (paths as { paths: string[] }).paths;
  expect(list).toContain('req.headers.if-none-match');
  expect(list).toContain('res.headers.etag');
});

// F11 S16: web research queries and page URLs are conversation content. They
// must never reach logs — the webresearch module carries a zero-logging static
// guard, and this proof covers the second layer: should any caller ever pass
// web traffic through the content-bearing keys pino knows about, the redact
// list strips them before serialization.
it('web research canaries in content-bearing keys never serialize', () => {
  const { pinoHttp } = createLoggingOptions('api');
  const paths = pinoHttp.redact;
  const list = Array.isArray(paths)
    ? paths
    : (paths as { paths: string[] }).paths;
  // The content-bearing keys a web query or URL would ride in if it leaked
  // upward — all must be on the redact list.
  for (const key of ['prompt', 'message', 'body', 'payload', 'documentText'])
    expect(list).toContain(key);
});
