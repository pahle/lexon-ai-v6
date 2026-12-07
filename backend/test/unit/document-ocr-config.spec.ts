// F7.1 task 10 step 3 — OCR orchestration configuration. The anti-deadlock
// invariant of spec §4.2/M6 is fail-closed at startup: the per-version page
// cap must never exceed the per-org rolling allowance, otherwise a version
// at the cap could never fit in the bucket and would wait forever.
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

describe('OCR orchestration configuration', () => {
  it('carries page cap, allowance, window, and concurrency with spec defaults', () => {
    const config = loadRuntimeConfig('document-worker', { ...common });
    expect(config.documents.ocrPageCap).toBe(500);
    expect(config.documents.ocrOrgAllowancePages).toBe(2000);
    expect(config.documents.ocrAllowanceWindowSeconds).toBe(86400);
    expect(config.documents.ocrConcurrency).toBe(1);
    expect(config.documents.convertConcurrency).toBe(1);
    expect(config.documents.ocrBatchPages).toBe(15);
  });

  it('fails closed at startup when the page cap exceeds the org rolling allowance', () => {
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        DOCUMENT_OCR_PAGE_CAP: '500',
        DOCUMENT_OCR_ORG_ALLOWANCE_PAGES: '499',
      }),
    ).toThrow(/DOCUMENT_OCR_PAGE_CAP/);
    // Equal is admissible: a version at the cap exactly fills the bucket.
    const valid = loadRuntimeConfig('document-worker', {
      ...common,
      DOCUMENT_OCR_PAGE_CAP: '500',
      DOCUMENT_OCR_ORG_ALLOWANCE_PAGES: '500',
    });
    expect(valid.documents.ocrPageCap).toBe(500);
    expect(valid.documents.ocrOrgAllowancePages).toBe(500);
  });

  it('fails closed when the OCR batch size exceeds the per-version page cap', () => {
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        DOCUMENT_OCR_PAGE_CAP: '20',
        DOCUMENT_OCR_ORG_ALLOWANCE_PAGES: '20',
        DOCUMENT_OCR_BATCH_PAGES: '21',
      }),
    ).toThrow(/DOCUMENT_OCR_BATCH_PAGES/);
    const valid = loadRuntimeConfig('document-worker', {
      ...common,
      DOCUMENT_OCR_PAGE_CAP: '20',
      DOCUMENT_OCR_ORG_ALLOWANCE_PAGES: '20',
      DOCUMENT_OCR_BATCH_PAGES: '20',
    });
    expect(valid.documents.ocrBatchPages).toBe(20);
  });

  it('bounds the lane concurrency to the spec maximum of two', () => {
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        DOCUMENT_OCR_CONCURRENCY: '3',
      }),
    ).toThrow();
    expect(() =>
      loadRuntimeConfig('document-worker', {
        ...common,
        DOCUMENT_OCR_CONCURRENCY: '0',
      }),
    ).toThrow();
    const valid = loadRuntimeConfig('document-worker', {
      ...common,
      DOCUMENT_OCR_CONCURRENCY: '2',
      DOCUMENT_CONVERT_CONCURRENCY: '2',
    });
    expect(valid.documents.ocrConcurrency).toBe(2);
    expect(valid.documents.convertConcurrency).toBe(2);
  });

  it('carries the OCR runner knobs with bounded defaults', () => {
    const config = loadRuntimeConfig('document-worker', { ...common });
    expect(config.documents.ocrPython).toBe('/opt/lexon/ocr-venv/bin/python');
    expect(config.documents.ocrDriver).toBe(
      '/opt/lexon/ocr-driver/ocr_driver.py',
    );
    expect(config.documents.ocrJobTimeoutMs).toBeGreaterThanOrEqual(60000);
    expect(config.documents.ocrProgressIntervalMs).toBeGreaterThanOrEqual(500);
  });
});
