// F7.1 task 7 — document-worker LibreOffice sandbox configuration. The
// timeout invariant of spec §3.5 is fail-closed at startup: the client
// timeout must exceed the sandbox kill timeout so the wrapper always answers
// first and a client abort is never the timeout enforcement mechanism.
import { describe, expect, it } from 'vitest';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

const base64Key = Buffer.alloc(32, 5).toString('base64');
const common = {
  DATABASE_APP_URL: 'postgresql://lexon_app:secret@localhost/test',
  VALKEY_QUEUE_URL: 'redis://localhost/0',
  VALKEY_STREAMS_URL: 'redis://localhost/0',
  VALKEY_LIMITER_URL: 'redis://localhost/0',
  HEALTH_FILE: '/tmp/health.json',
  HEALTH_WRITE_INTERVAL_MS: '5000',
  HEALTH_STALE_MS: '20000',
  DEPENDENCY_TIMEOUT_MS: '2000',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY: 'a',
  S3_SECRET_KEY: 's',
  S3_REGION: 'us-east-1',
  DOCUMENT_OBJECT_KEK: base64Key,
  DOCUMENT_OBJECT_KEK_KID: 'k1',
};

describe('LibreOffice sandbox configuration', () => {
  it('carries sandbox host/port and both timeout knobs with safe defaults', () => {
    const config = loadRuntimeConfig('document-worker', { ...common });
    expect(config.documents.libreofficeHost).toBe('libreoffice-sandbox');
    expect(config.documents.libreofficePort).toBe(8080);
    expect(config.documents.libreofficeKillTimeoutMs).toBe(120_000);
    // The default client timeout is strictly longer than the default kill
    // timeout — the invariant holds out of the box.
    expect(config.documents.libreofficeClientTimeoutMs).toBeGreaterThan(
      config.documents.libreofficeKillTimeoutMs,
    );
  });

  it('fails closed at startup when the client timeout does not exceed the kill timeout', () => {
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        LIBREOFFICE_KILL_TIMEOUT_MS: '4000',
        LIBREOFFICE_CLIENT_TIMEOUT_MS: '4000',
      }),
    ).toThrow(/LIBREOFFICE_CLIENT_TIMEOUT_MS/);
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        LIBREOFFICE_KILL_TIMEOUT_MS: '4000',
        LIBREOFFICE_CLIENT_TIMEOUT_MS: '3000',
      }),
    ).toThrow(/LIBREOFFICE_CLIENT_TIMEOUT_MS/);
    const valid = loadRuntimeConfig('document-worker', {
      ...common,
      LIBREOFFICE_KILL_TIMEOUT_MS: '4000',
      LIBREOFFICE_CLIENT_TIMEOUT_MS: '4001',
    });
    expect(valid.documents.libreofficeClientTimeoutMs).toBe(4001);
  });

  it('rejects non-positive or absent timeout values', () => {
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        LIBREOFFICE_KILL_TIMEOUT_MS: '0',
      }),
    ).toThrow(/LIBREOFFICE_KILL_TIMEOUT_MS/);
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        LIBREOFFICE_CLIENT_TIMEOUT_MS: '-5',
      }),
    ).toThrow(/LIBREOFFICE_CLIENT_TIMEOUT_MS/);
  });
});
