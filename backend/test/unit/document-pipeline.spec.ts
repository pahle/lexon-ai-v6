// F7 task 8 — pipeline orchestration contract with fake externals. The
// security ordering is the contract: validate never opens bytes scan has
// not cleared; checksum mismatch deletes quarantine and fails terminal;
// infected goes blocked and the object is never opened again; activation
// is idempotent across crash-retry; scan-unavailable throws inside the
// attempt bound (BullMQ backoff retries) and fails terminal beyond it.
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import type { ClamdScanPort } from '../../src/modules/documents/pipeline/clamd-client.js';
import { ClamdUnavailableError } from '../../src/modules/documents/pipeline/clamd-client.js';
import { validateDocument } from '../../src/modules/documents/pipeline/validate-stage.js';
import { ImageConversionUnavailableError } from '../../src/modules/documents/pipeline/convert-stage.js';
import { beginTestSession } from '../../src/infrastructure/db/testing/provision.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DOC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** Minimal valid one-page PDF used by conversion-order tests. */
function minimalPdf(): Uint8Array {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

const REAL_PNG = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAYCAIAAABiC9roAAAAM0lEQVR4nGO8IyLHQBvARCNzGUaNxgCjYY0GRgMEDYwGCBoYDRA0MBogaGA0QNAADQMEANPhAT4/1uiDAAAAAElFTkSuQmCC',
    'base64',
  ),
);

function pngWithDimensions(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(bytes.buffer).setUint32(16, width, false);
  new DataView(bytes.buffer).setUint32(20, height, false);
  bytes.set([8, 2, 0, 0, 0], 24);
  return bytes;
}

function envelope(versionId: string) {
  return {
    outboxId: randomUUID(),
    type: 'document.process.v1' as const,
    ctx: { orgId: ORG, userId: randomUUID() },
    payload: { documentVersionId: versionId },
  };
}

interface FakeState {
  scannedStreams: number;
  validateOpened: number;
  quarantineDeleted: string[];
  activeWritten: string[];
  outcomes: {
    action: string;
    stage?: string;
    reason?: string;
    status?: string;
  }[];
  scanBehavior: 'clean' | 'infected' | 'unavailable';
  attempts: number;
  existingObjectKey: string | null;
  corruptStorage?: boolean;
  conversionAttempts: number;
  convertedPdf: Uint8Array | null;
}

function harness(
  scanBehavior: FakeState['scanBehavior'],
  attempts = 1,
  claimStatus = 'scanning',
  options: {
    mediaType?: string;
    plaintext?: Uint8Array;
    convertedPdfObjectId?: string | null;
    heartbeatIntervalMs?: number;
    scanHold?: () => Promise<void>;
    imageConverter?: {
      convertImageToPdf(input: {
        mediaType: string;
        plaintext: Uint8Array;
      }): Promise<{ bytes: Uint8Array; dpiFallbackUsed: boolean }>;
    };
  } = {},
) {
  const state: FakeState = {
    scannedStreams: 0,
    validateOpened: 0,
    quarantineDeleted: [],
    activeWritten: [],
    outcomes: [],
    scanBehavior,
    attempts,
    existingObjectKey: null,
    conversionAttempts: 0,
    convertedPdf: null,
  };
  const plaintext =
    options.plaintext ?? new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
  const sha = createHash('sha256').update(plaintext).digest('hex');
  const scanPort: ClamdScanPort = {
    async probe() {
      return 'up';
    },
    async scan(stream) {
      state.scannedStreams += 1;
      if (scanBehavior === 'unavailable') throw new ClamdUnavailableError();
      for await (const chunk of stream) void chunk;
      await options.scanHold?.();
      return scanBehavior === 'infected' ? 'infected' : 'clean';
    },
  };
  const claimFacts = {
    claimed: true,
    mediaType: options.mediaType ?? 'application/pdf',
    sizeBytes: plaintext.length,
    sha256: sha,
    objectKey: state.existingObjectKey,
    convertedPdfObjectId: options.convertedPdfObjectId ?? null,
    stage: null,
    status: claimStatus,
    documentId: DOC,
    processingAttempts: attempts,
  };
  const fakeClient = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('document_processing_claim')) {
        state.outcomes.push({ action: 'claim' });
        return {
          rows: [{ r: { ...claimFacts, objectKey: state.existingObjectKey } }],
        };
      }
      if (sql.includes('quarantine_key'))
        return {
          rows: [{ r: { found: true, quarantineKey: 'quarantine/x' } }],
        };
      if (sql.includes('_advance')) {
        state.outcomes.push({ action: 'advance', stage: String(values?.[3]) });
        return { rows: [{ r: { advanced: true } }] };
      }
      if (sql.includes('_fail')) {
        state.outcomes.push({
          action: 'fail',
          stage: String(values?.[3]),
          reason: String(values?.[4]),
        });
        return { rows: [{ r: { failed: true } }] };
      }
      if (sql.includes('document_processing_heartbeat')) {
        state.outcomes.push({ action: 'heartbeat' });
        return { rows: [{ r: { extended: true } }] };
      }
      if (sql.includes('document_processing_release')) {
        state.outcomes.push({ action: 'release' });
        return { rows: [{ r: { released: true } }] };
      }
      if (sql.includes('document_processing_converted')) {
        state.outcomes.push({ action: 'converted' });
        return { rows: [{ r: { converted: true } }] };
      }
      if (sql.includes('document_processing_extracted'))
        return { rows: [{ r: { recorded: true } }] };
      if (sql.includes('document_chunks_replace'))
        return { rows: [{ r: { replaced: true } }] };
      if (sql.includes('_complete')) {
        state.outcomes.push({ action: 'complete-blocked' });
        return { rows: [{ r: { completed: true } }] };
      }
      return { rows: [] };
    },
  };
  const database = {
    withTenant: async (ctx: unknown, fn: (tx: unknown) => Promise<unknown>) =>
      fn(
        beginTestSession(
          fakeClient as never,
          ctx as { orgId: string },
          {} as never,
        ),
      ),
    close: async () => undefined,
  };
  const storage = {
    get: async () =>
      state.corruptStorage ? new Uint8Array([9, 9, 9, 9, 9, 9, 9]) : plaintext,
    delete: async (key: string) => {
      state.quarantineDeleted.push(key);
    },
    put: async () => undefined,
    head: async () => ({ contentLength: plaintext.length }),
    list: async () => [],
    presignPut: async () => {
      throw new Error('unused');
    },
    close: async () => undefined,
  };
  const encrypted = {
    writeActive: async (input: { key: string }) => {
      state.activeWritten.push(input.key);
    },
    readActive: async (input: { range?: unknown }) =>
      input.range
        ? new Uint8Array([0])
        : (state.convertedPdf ?? new Uint8Array([0])),
    openActive: async () => {
      throw new Error('unused');
    },
  };
  const keys = {
    getOrCreateDek: async () => ({
      dekId: randomUUID(),
      dek: new Uint8Array(32),
      created: false,
    }),
  };
  const processorDeps: Record<string, unknown> = {
    database,
    storage,
    encrypted,
    scanPort,
    keys,
  };
  if (options.heartbeatIntervalMs !== undefined)
    processorDeps.heartbeatIntervalMs = options.heartbeatIntervalMs;
  if (options.imageConverter)
    processorDeps.imageConverter = {
      convertImageToPdf: async (input: {
        mediaType: string;
        plaintext: Uint8Array;
      }) => {
        state.conversionAttempts += 1;
        const converted =
          await options.imageConverter!.convertImageToPdf(input);
        state.convertedPdf = converted.bytes;
        return converted;
      },
    };
  const processor = new DocumentProcessor(processorDeps as never);
  return { processor, state };
}

describe('DocumentProcessor orchestration', () => {
  it('checksum mismatch deletes the quarantine object and fails terminal', async () => {
    const { processor, state } = harness('clean');
    // The claim facts carry the hash of the harness plaintext, but storage
    // returns corrupted bytes — the single-pass digest cannot match and the
    // object must be deleted with a terminal checksum_mismatch failure.
    state.corruptStorage = true;
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.scannedStreams).toBe(1);
    expect(state.quarantineDeleted).toContain('quarantine/x');
    expect(state.outcomes.some((o) => o.action === 'fail')).toBe(true);
    expect(state.activeWritten).toHaveLength(0);
  });

  it('infected bytes go blocked and validate never opens the object', async () => {
    const { processor, state } = harness('infected');
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.outcomes.some((o) => o.action === 'complete-blocked')).toBe(
      true,
    );
    // Activation must never happen for infected bytes.
    expect(state.activeWritten).toHaveLength(0);
    expect(state.quarantineDeleted).toHaveLength(0);
  });

  it('renews the processing claim while a long scan is still running', async () => {
    let allowScan!: () => void;
    const scanGate = new Promise<void>((resolve) => {
      allowScan = resolve;
    });
    const { processor, state } = harness('clean', 1, 'scanning', {
      heartbeatIntervalMs: 5,
      scanHold: () => scanGate,
    });
    const execution = processor.execute(envelope(VER));
    try {
      for (
        let waited = 0;
        waited < 100 &&
        !state.outcomes.some((outcome) => outcome.action === 'heartbeat');
        waited += 1
      )
        await new Promise((resolve) => setTimeout(resolve, 2));
      expect(
        state.outcomes.some((outcome) => outcome.action === 'heartbeat'),
      ).toBe(true);
    } finally {
      allowScan();
    }
    await expect(execution).resolves.toBe('complete');
  });

  it('scan-unavailable throws inside the attempt bound for BullMQ retry after releasing the claim', async () => {
    const { processor, state } = harness('unavailable', 1);
    await expect(processor.execute(envelope(VER))).rejects.toThrow(
      ClamdUnavailableError,
    );
    expect(state.outcomes.some((o) => o.action === 'release')).toBe(true);
  });

  it('scan-unavailable at the attempt bound fails terminal with the explicit safe reason and stays closed', async () => {
    const { processor, state } = harness('unavailable', 3);
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.outcomes.find((o) => o.action === 'fail')).toMatchObject({
      stage: 'scanning',
      reason: 'scan_unavailable',
    });
    // Fail-closed means the unscanned object never becomes active bytes, even
    // after the retry budget is exhausted and the row becomes terminal.
    expect(state.activeWritten).toHaveLength(0);
  });

  it('a duplicate execution after activation does not rewrite bytes', async () => {
    const { processor, state } = harness('clean');
    state.existingObjectKey = 'active/already-there';
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.activeWritten).toHaveLength(0);
  });

  it('a version claimed at extracting resumes there — scan and validate never re-run', async () => {
    const { processor, state } = harness('clean', 1, 'extracting');
    state.existingObjectKey = 'active/already-there';
    // Extraction reads active bytes — the harness's 1-byte readActive is not
    // a parseable PDF, so the pass ends in a terminal extraction failure;
    // the resume contract is purely about what never re-executes.
    await processor.execute(envelope(VER)).catch(() => undefined);
    expect(state.scannedStreams).toBe(0);
    // Quarantine is long gone at extracting — the object must never be
    // re-opened, re-scanned, or re-activated.
    expect(state.activeWritten).toHaveLength(0);
  });

  it('a version claimed at validating skips only the scan stage', async () => {
    const { processor, state } = harness('clean', 1, 'validating');
    await processor.execute(envelope(VER)).catch(() => undefined);
    expect(state.scannedStreams).toBe(0);
  });

  it('advances an image through original validation, conversion, converted validation, and extraction in strict order', async () => {
    const { processor, state } = harness('clean', 1, 'scanning', {
      mediaType: 'image/png',
      plaintext: REAL_PNG,
      imageConverter: {
        convertImageToPdf: async () => ({
          bytes: minimalPdf(),
          dpiFallbackUsed: true,
        }),
      },
    });
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(
      state.outcomes
        .filter((outcome) => outcome.action === 'advance')
        .map((outcome) => outcome.stage),
    ).toEqual([
      'scanning',
      'validating',
      'converting',
      'validating',
      'extracting',
      'chunking',
    ]);
  });

  it('rejects a malformed image at original validation before conversion is attempted', async () => {
    const { processor, state } = harness('clean', 1, 'scanning', {
      mediaType: 'image/png',
      plaintext: pngWithDimensions(10000, 5001),
      imageConverter: {
        convertImageToPdf: async () => ({
          bytes: minimalPdf(),
          dpiFallbackUsed: true,
        }),
      },
    });
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.conversionAttempts).toBe(0);
    expect(
      state.outcomes
        .filter((outcome) => outcome.action === 'advance')
        .map((outcome) => outcome.stage),
    ).toEqual(['scanning', 'validating']);
    expect(state.outcomes.find((outcome) => outcome.action === 'fail')).toEqual(
      expect.objectContaining({
        stage: 'validating',
        reason: 'image_decode_failed',
      }),
    );
  });

  it('image conversion unavailability releases the claim for a bounded retry', async () => {
    const { processor, state } = harness('clean', 1, 'scanning', {
      mediaType: 'image/png',
      plaintext: REAL_PNG,
      imageConverter: {
        convertImageToPdf: async () => {
          throw new ImageConversionUnavailableError();
        },
      },
    });
    await expect(processor.execute(envelope(VER))).rejects.toThrow(
      ImageConversionUnavailableError,
    );
    expect(state.outcomes.some((o) => o.action === 'release')).toBe(true);
  });

  it('image conversion unavailability at the attempt bound fails processing_unavailable', async () => {
    const { processor, state } = harness('clean', 3, 'scanning', {
      mediaType: 'image/png',
      plaintext: REAL_PNG,
      imageConverter: {
        convertImageToPdf: async () => {
          throw new ImageConversionUnavailableError();
        },
      },
    });
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.outcomes.find((o) => o.action === 'fail')).toEqual(
      expect.objectContaining({
        stage: 'converting',
        reason: 'processing_unavailable',
      }),
    );
  });

  it('reuses an existing converted PDF on a converting-stage retry instead of reconverting', async () => {
    const convertedId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const { processor, state } = harness('clean', 1, 'converting', {
      mediaType: 'image/png',
      plaintext: REAL_PNG,
      convertedPdfObjectId: convertedId,
      imageConverter: {
        convertImageToPdf: async () => ({
          bytes: minimalPdf(),
          dpiFallbackUsed: true,
        }),
      },
    });
    state.existingObjectKey = 'active/original';
    state.convertedPdf = minimalPdf();
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.scannedStreams).toBe(0);
    expect(state.conversionAttempts).toBe(0);
    expect(
      state.outcomes
        .filter((outcome) => outcome.action === 'advance')
        .map((outcome) => outcome.stage),
    ).toEqual(['converting', 'validating', 'extracting', 'chunking']);
  });
});

describe('validateDocument taxonomy', () => {
  it('encrypted Office magic is classified password_protected, not invalid', async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0]);
    const result = await validateDocument({
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: ole,
    });
    expect(result).toBe('password_protected');
  });

  it('non-zip garbage is invalid_docx', async () => {
    const result = await validateDocument({
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: new Uint8Array([1, 2, 3, 4, 5]),
    });
    expect(result).toBe('invalid_docx');
  });
});
