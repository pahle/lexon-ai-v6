import { describe, expect, test } from 'vitest';
import type { ComposerDocumentUploadReference } from '@lexon/contracts';
import {
  waitForComposerUploads,
  type ComposerUploadReadinessRow,
} from '../../src/modules/documents/composer-upload-readiness.js';

const reference: ComposerDocumentUploadReference = {
  uploadSessionId: '11111111-1111-4111-8111-111111111111',
  fileId: '22222222-2222-4222-8222-222222222222',
  displayName: 'contract.pdf',
  mediaType: 'application/pdf',
  state: 'uploading',
};

function clock() {
  let now = 0;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
  };
}

function row(
  patch: Partial<ComposerUploadReadinessRow>,
): ComposerUploadReadinessRow {
  return {
    fileState: 'uploaded',
    refusalReason: null,
    resultingDocumentId: null,
    resultingVersionId: null,
    versionStatus: null,
    ...patch,
  };
}

describe('waitForComposerUploads', () => {
  test('returns the materialized ids when processing becomes ready before the bounded wait expires', async () => {
    const time = clock();
    const states = [
      row({ fileState: 'uploaded' }),
      row({
        fileState: 'completed',
        resultingDocumentId: '33333333-3333-4333-8333-333333333333',
        resultingVersionId: '44444444-4444-4444-8444-444444444444',
        versionStatus: 'extracting',
      }),
      row({
        fileState: 'completed',
        resultingDocumentId: '33333333-3333-4333-8333-333333333333',
        resultingVersionId: '44444444-4444-4444-8444-444444444444',
        versionStatus: 'ready',
      }),
    ];
    let reads = 0;
    const result = await waitForComposerUploads([reference], {
      read: async () => states[Math.min(reads++, states.length - 1)]!,
      now: time.now,
      sleep: time.sleep,
      waitMs: 90_000,
      pollMs: 1_000,
    });
    expect(result).toEqual({
      elapsedMs: 2_000,
      documents: [
        {
          ...reference,
          documentId: '33333333-3333-4333-8333-333333333333',
          documentVersionId: '44444444-4444-4444-8444-444444444444',
          state: 'ready',
          outcome: 'ready',
        },
      ],
    });
  });

  test('times processing uploads out deterministically at the configured budget and continues with the file named', async () => {
    const time = clock();
    const result = await waitForComposerUploads([reference], {
      read: async () =>
        row({
          fileState: 'completed',
          resultingDocumentId: '33333333-3333-4333-8333-333333333333',
          resultingVersionId: '44444444-4444-4444-8444-444444444444',
          versionStatus: 'extracting',
        }),
      now: time.now,
      sleep: time.sleep,
      waitMs: 5_000,
      pollMs: 1_000,
    });
    expect(result.elapsedMs).toBe(5_000);
    expect(result.documents).toEqual([
      {
        ...reference,
        documentId: '33333333-3333-4333-8333-333333333333',
        documentVersionId: '44444444-4444-4444-8444-444444444444',
        state: 'processing',
        outcome: 'timed_out',
      },
    ]);
  });

  test('treats refused and blocked uploads as terminal failures instead of waiting for them', async () => {
    const time = clock();
    const result = await waitForComposerUploads(
      [
        reference,
        {
          ...reference,
          fileId: '55555555-5555-4555-8555-555555555555',
          displayName: 'blocked.pdf',
        },
      ],
      {
        read: async (_session, fileId) =>
          fileId === reference.fileId
            ? row({ fileState: 'refused', refusalReason: 'malware_detected' })
            : row({
                fileState: 'completed',
                resultingDocumentId: '33333333-3333-4333-8333-333333333333',
                resultingVersionId: '44444444-4444-4444-8444-444444444444',
                versionStatus: 'blocked',
              }),
        now: time.now,
        sleep: time.sleep,
        waitMs: 90_000,
        pollMs: 1_000,
      },
    );
    expect(result.elapsedMs).toBe(0);
    expect(
      result.documents.map((document) => [
        document.displayName,
        document.outcome,
      ]),
    ).toEqual([
      ['contract.pdf', 'failed'],
      ['blocked.pdf', 'failed'],
    ]);
  });

  test('renders a server-side availability note naming timed-out and failed uploads', async () => {
    const time = clock();
    const result = await waitForComposerUploads(
      [
        reference,
        {
          ...reference,
          fileId: '55555555-5555-4555-8555-555555555555',
          displayName: 'blocked.pdf',
        },
      ],
      {
        read: async (_session, fileId) =>
          fileId === reference.fileId
            ? row({ fileState: 'completed', versionStatus: 'extracting' })
            : row({ fileState: 'refused', refusalReason: 'malware_detected' }),
        now: time.now,
        sleep: time.sleep,
        waitMs: 5_000,
        pollMs: 1_000,
      },
    );
    const { composerUploadReadinessNote } =
      await import('../../src/modules/documents/composer-upload-readiness.js');
    const note = composerUploadReadinessNote(result);
    expect(note).toContain('contract.pdf: timed_out after 5 seconds');
    expect(note).toContain('blocked.pdf: failed or refused');
    expect(note).not.toContain('Do not claim');
  });

  test('runs the continuation probe on every poll so cancellation is prompt', async () => {
    const time = clock();
    let probes = 0;
    await waitForComposerUploads([reference], {
      read: async () => row({ fileState: 'completed', versionStatus: 'extracting' }),
      now: time.now,
      sleep: time.sleep,
      waitMs: 3_000,
      pollMs: 1_000,
      checkContinue: () => {
        probes += 1;
      },
    });
    expect(probes).toBeGreaterThanOrEqual(4);
  });
});
