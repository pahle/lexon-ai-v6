import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { AddinInsertionService } from '../../src/modules/word-addin/addin-insertion.service.js';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

// F19 task 9 insertion package (spec §4.7/§4.8): fragments exist only after
// approval, only while the snapshot is fresh, never persisted, never before
// revalidation. Unapproved, stale, conflicting, or absent references fail
// with one uniform rejection — no oracle into proposal state.

const AUTHOR = 'Lexon AI (on behalf of Integration User)';

function fixtureParts() {
  return { bytes: makeEditorFixtureDocx() };
}

function snapshotHashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function harness(documentBytes: Uint8Array) {
  const editor = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  const state = { current: documentBytes };
  const documents = {
    get current() {
      return state.current;
    },
    set current(bytes: Uint8Array) {
      state.current = bytes;
    },
    load: async (_caller: unknown, documentId: string) => {
      if (documentId !== 'doc-1') return null;
      return {
        bytes: state.current,
        snapshotHash: snapshotHashOf(state.current),
      };
    },
  };
  const operations = new Map<string, Record<string, unknown>>();
  const service = new AddinInsertionService({
    editor,
    documents,
    operations: {
      load: async (_caller: unknown, operationId: string) =>
        operations.get(operationId) ?? null,
    } as never,
    authorFor: () => AUTHOR,
  });
  return { service, editor, documents, operations };
}

function approvedOperation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'op-1',
    orgId: 'org-1',
    runId: 'run-1',
    status: 'completed',
    decision: 'approve',
    toolName: 'word_insertion',
    args: {
      documentId: 'doc-1',
      // F19 §4.7.1: the approved args bind document/version facts and the
      // target fingerprint — freshness revalidation compares CURRENT
      // document state against these facts, never the F5 operation hash.
      documentSha256: snapshotHashOf(makeEditorFixtureDocx()),
      targetFingerprint: createHash('sha256')
        .update('within 7 days', 'utf8')
        .digest('hex'),
      substitutions: [
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          reason: 'Align the payment deadline.',
        },
      ],
    },
    // The F5 snapshot hash is the canonical ARGS hash — it binds the
    // decision, not document freshness.
    snapshotHash: 'canonical-args-hash',
    ...overrides,
  };
}

const CALLER = { orgId: 'org-1', userId: 'user-1' } as const;

test('approved operation with fresh snapshot yields an attributed fragment exactly once per retrieval', async () => {
  const { service, editor, operations } = harness(makeEditorFixtureDocx());
  try {
    operations.set('op-1', approvedOperation());
    const first = await service.retrievePackage(CALLER, {
      runId: 'run-1',
      operationId: 'op-1',
    });
    expect(first.ooxml).toContain('<w:ins');
    expect(first.ooxml).toContain('within 30 days');
    expect(first.ooxml).toContain(`w:author="${AUTHOR}"`);
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Repeated retrieval while freshness holds regenerates a semantically
    // equivalent fragment — never byte-identity assumptions (w:date varies).
    const second = await service.retrievePackage(CALLER, {
      runId: 'run-1',
      operationId: 'op-1',
    });
    expect(second.ooxml).toContain('within 30 days');
    expect(second.ooxml).toContain('<w:ins');
  } finally {
    await editor.close();
  }
});

test('target fingerprint mismatch fails uniformly even on a fresh document', async () => {
  const { service, editor, operations } = harness(makeEditorFixtureDocx());
  try {
    operations.set(
      'fingerprint',
      approvedOperation({
        args: {
          ...approvedOperation().args,
          targetFingerprint: createHash('sha256')
            .update('different text', 'utf8')
            .digest('hex'),
        },
      }),
    );
    await expect(
      service.retrievePackage(CALLER, {
        runId: 'run-1',
        operationId: 'fingerprint',
      }),
    ).rejects.toMatchObject({ message: 'addin_insertion_unavailable' });
  } finally {
    await editor.close();
  }
});

test('unapproved, stale, foreign, and absent references fail uniformly', async () => {
  const { service, editor, operations, documents } = harness(
    makeEditorFixtureDocx(),
  );
  try {
    operations.set('pending', approvedOperation({ id: 'pending', decision: null }));
    operations.set('rejected', approvedOperation({ id: 'rejected', decision: 'reject' }));
    operations.set('foreign', approvedOperation({ id: 'foreign', orgId: 'org-2' }));
    operations.set('wrongrun', approvedOperation({ id: 'wrongrun', runId: 'run-2' }));
    operations.set('stale', approvedOperation({ id: 'stale' }));
    operations.set(
      'fingerprint',
      approvedOperation({
        id: 'fingerprint',
        args: {
          ...approvedOperation().args,
          targetFingerprint: createHash('sha256')
            .update('different text', 'utf8')
            .digest('hex'),
        },
      }),
    );
    // Stale: document changed after approval — snapshot hash diverges.
    documents.current = zipSync({
      'word/document.xml': strToU8('<w:document xmlns:w="x"/>'),
    });
    const uniform = 'addin_insertion_unavailable';
    for (const [operationId, runId] of [
      ['pending', 'run-1'],
      ['rejected', 'run-1'],
      ['foreign', 'run-1'],
      ['wrongrun', 'run-1'],
      ['stale', 'run-1'],
      ['nonexistent', 'run-1'],
      ['op-1', 'run-1'],
    ] as const) {
      const failure = await service
        .retrievePackage(CALLER, { runId, operationId })
        .then(
          () => 'unexpected-success',
          (error: unknown) =>
            error instanceof Error ? error.message : 'unknown',
        );
      expect(failure, operationId).toBe(uniform);
    }
  } finally {
    await editor.close();
  }
});

test('the worker is invoked only after approval and snapshot revalidation', async () => {
  const { service, editor, operations } = harness(makeEditorFixtureDocx());
  try {
    let editorInvocations = 0;
    const countingEditor = new Proxy(editor, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (property === 'applySuggestions' || property === 'buildFragment') {
          return async (...args: unknown[]) => {
            editorInvocations += 1;
            return (value as (...a: unknown[]) => unknown)(...args);
          };
        }
        return value;
      },
    });
    const counting = new AddinInsertionService({
      editor: countingEditor,
      documents: {
        async load() {
          return {
            bytes: makeEditorFixtureDocx(),
            snapshotHash: snapshotHashOf(makeEditorFixtureDocx()),
          };
        },
      },
      operations: {
        load: async () => approvedOperation({ decision: null }),
      } as never,
      authorFor: () => AUTHOR,
    });
    await expect(
      counting.retrievePackage(CALLER, { runId: 'run-1', operationId: 'op-1' }),
    ).rejects.toMatchObject({ message: 'addin_insertion_unavailable' });
    expect(editorInvocations).toBe(0);
  } finally {
    await editor.close();
  }
});
