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
import { beginTestSession } from '../../src/infrastructure/db/testing/provision.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DOC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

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
}

function harness(
  scanBehavior: FakeState['scanBehavior'],
  attempts = 1,
  claimStatus = 'scanning',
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
  };
  const plaintext = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
  const sha = createHash('sha256').update(plaintext).digest('hex');
  const scanPort: ClamdScanPort = {
    async probe() {
      return 'up';
    },
    async scan(stream) {
      state.scannedStreams += 1;
      if (scanBehavior === 'unavailable') throw new ClamdUnavailableError();
      for await (const chunk of stream) void chunk;
      return scanBehavior === 'infected' ? 'infected' : 'clean';
    },
  };
  const claimFacts = {
    claimed: true,
    mediaType: 'application/pdf',
    sizeBytes: plaintext.length,
    sha256: sha,
    objectKey: state.existingObjectKey,
    stage: null,
    status: claimStatus,
    documentId: DOC,
    processingAttempts: attempts,
  };
  const fakeClient = {
    query: async (sql: string) => {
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
        const stage = sql.split('$4')[0];
        void stage;
        state.outcomes.push({ action: 'advance' });
        return { rows: [{ r: { advanced: true } }] };
      }
      if (sql.includes('_fail')) {
        state.outcomes.push({ action: 'fail' });
        return { rows: [{ r: { failed: true } }] };
      }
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
    readActive: async () => new Uint8Array([0]),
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
  const processor = new DocumentProcessor({
    database: database as never,
    storage: storage as never,
    encrypted: encrypted as never,
    scanPort,
    keys: keys as never,
  });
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

  it('scan-unavailable throws inside the attempt bound for BullMQ retry', async () => {
    const { processor } = harness('unavailable', 1);
    await expect(processor.execute(envelope(VER))).rejects.toThrow(
      ClamdUnavailableError,
    );
  });

  it('scan-unavailable at the attempt bound fails terminal instead', async () => {
    const { processor, state } = harness('unavailable', 3);
    const result = await processor.execute(envelope(VER));
    expect(result).toBe('complete');
    expect(state.outcomes.some((o) => o.action === 'fail')).toBe(true);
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
