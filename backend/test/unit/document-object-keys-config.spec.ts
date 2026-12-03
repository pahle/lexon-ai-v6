import { describe, expect, it } from 'vitest';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

const base64Key = Buffer.alloc(32, 5).toString('base64');
const common = {
  DATABASE_APP_URL: 'postgresql://lexon_app:secret@localhost/test',
  DATABASE_POOL_MAX: '5',
  QUEUE_PREFIX: 'bull',
  JOB_RECEIPT_RETENTION_SECONDS: '2592000',
  DATABASE_STATEMENT_TIMEOUT_MS: '10000',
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
};

describe('DOCUMENT_OBJECT_KEK configuration', () => {
  it('is required for the document-worker runtime', () => {
    expect(() => loadRuntimeConfig('document-worker', { ...common })).toThrow(
      /DOCUMENT_OBJECT_KEK/,
    );
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        DOCUMENT_OBJECT_KEK: base64Key,
      }),
    ).toThrow(/DOCUMENT_OBJECT_KEK_KID/);
  });

  it('rejects malformed key material', () => {
    for (const bad of [
      'not-base64!!!',
      Buffer.alloc(16, 5).toString('base64'),
      Buffer.alloc(64, 5).toString('base64'),
      '',
    ])
      expect(() =>
        loadRuntimeConfig('document-worker', {
          ...common,
          DOCUMENT_OBJECT_KEK: bad,
          DOCUMENT_OBJECT_KEK_KID: 'k1',
        }),
      ).toThrow(/DOCUMENT_OBJECT_KEK/);
  });

  it('decodes exactly 32 bytes with the key id', () => {
    const config = loadRuntimeConfig('document-worker', {
      ...common,
      DOCUMENT_OBJECT_KEK: base64Key,
      DOCUMENT_OBJECT_KEK_KID: 'k1',
    });
    expect(config.documentObjectKeys.kekKid).toBe('k1');
    expect(config.documentObjectKeys.kek.length).toBe(32);
    expect(Buffer.from(config.documentObjectKeys.kek)).toEqual(
      Buffer.alloc(32, 5),
    );
  });

  it('is not required for runtimes that never touch document objects', () => {
    const config = loadRuntimeConfig('dispatcher', {
      ...common,
      DISPATCHER_LEASE_MS: '15000',
      QUEUE_ENQUEUE_TIMEOUT_MS: '2000',
    });
    expect(config).not.toHaveProperty('documentObjectKeys');
  });
});
