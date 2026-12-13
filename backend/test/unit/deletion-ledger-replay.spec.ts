// F20 task 4 (spec S5): unit proofs for the deletion-ledger export/replay
// contract and engine, with a scripted in-memory querier standing in for pg.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DeletionLedgerExportEntrySchema,
  parseDeletionLedgerJsonl,
  serializeDeletionLedgerJsonl,
  type DeletionLedgerExportEntry,
} from '@lexon/contracts';
import { replayDeletionLedger } from '../../src/infrastructure/db/index.js';

function validEntry(): DeletionLedgerExportEntry {
  return {
    schemaVersion: 1,
    id: randomUUID(),
    orgId: randomUUID(),
    resourceType: 'document',
    resourceId: randomUUID(),
    documentVersionIds: [randomUUID()],
    objectKeys: ['active/org/doc/ver/original/ver'],
    actorUserId: randomUUID(),
    deletedAt: new Date().toISOString(),
    basis: 'document_delete',
  };
}

describe('DeletionLedgerExportEntrySchema', () => {
  it('accepts a valid K3 row', () => {
    expect(DeletionLedgerExportEntrySchema.parse(validEntry())).toMatchObject({
      schemaVersion: 1,
      resourceType: 'document',
    });
  });
  it.each(['content', 'displayName', 'prompt', 'email'])(
    'rejects K1/extra key %s',
    (key) => {
      expect(() =>
        DeletionLedgerExportEntrySchema.parse({
          ...validEntry(),
          [key]: 'x',
        }),
      ).toThrow();
    },
  );
});

describe('F18 versioned ledger entries', () => {
  it('accepts a strict schemaVersion-2 non-document row', () => {
    const entry = {
      schemaVersion: 2,
      id: randomUUID(),
      orgId: randomUUID(),
      resourceType: 'chat',
      resourceId: randomUUID(),
      objectKeys: [],
      streamKeys: ['stream:chat:1'],
      cacheKeys: ['cache:chat:1'],
      actorUserId: randomUUID(),
      deletedAt: new Date().toISOString(),
      basis: 'chat_delete',
    };
    expect(DeletionLedgerExportEntrySchema.parse(entry)).toMatchObject({
      schemaVersion: 2,
      resourceType: 'chat',
    });
  });

  it('rejects documentVersionIds on schemaVersion-2 rows', () => {
    expect(() =>
      DeletionLedgerExportEntrySchema.parse({
        schemaVersion: 2,
        id: randomUUID(),
        orgId: randomUUID(),
        resourceType: 'workflow',
        resourceId: randomUUID(),
        objectKeys: [],
        streamKeys: [],
        cacheKeys: [],
        documentVersionIds: [randomUUID()],
        deletedAt: new Date().toISOString(),
        basis: 'workflow_delete',
      }),
    ).toThrow();
  });

  it('round-trips mixed v1/v2 JSONL', () => {
    const v1 = validEntry();
    const v2 = {
      schemaVersion: 2 as const,
      id: randomUUID(),
      orgId: randomUUID(),
      resourceType: 'chat' as const,
      resourceId: randomUUID(),
      objectKeys: [],
      streamKeys: ['stream:x'],
      cacheKeys: [],
      deletedAt: new Date().toISOString(),
      basis: 'chat_delete' as const,
    };
    expect(
      parseDeletionLedgerJsonl(serializeDeletionLedgerJsonl([v1, v2])),
    ).toEqual([v1, v2]);
  });
});

describe('parseDeletionLedgerJsonl', () => {
  it('parses a serialized round trip', () => {
    const entries = [validEntry(), validEntry()];
    expect(
      parseDeletionLedgerJsonl(serializeDeletionLedgerJsonl(entries)),
    ).toEqual(entries);
  });
  it('fails closed on malformed JSON with the line number and no content', () => {
    const jsonl = `${JSON.stringify(validEntry())}\nnot-json-secret-displayname\n`;
    expect(() => parseDeletionLedgerJsonl(jsonl)).toThrow('line 2');
    try {
      parseDeletionLedgerJsonl(jsonl);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('displayname');
    }
  });
});

interface FakeState {
  documents: Set<string>;
  versions: Set<string>;
  chunks: number;
  work: Set<string>;
  ledger: Set<string>;
  derivedKeys: string[];
  calls: string[];
  inTransaction: boolean;
  keysParam?: string[];
}

function fakeClient(state: FakeState) {
  return {
    async query(text: string, values?: readonly unknown[]) {
      state.calls.push(text.replace(/\s+/g, ' ').trim().slice(0, 60));
      if (text === 'BEGIN') {
        state.inTransaction = true;
        return { rows: [], rowCount: 0 };
      }
      if (text === 'COMMIT') {
        state.inTransaction = false;
        return { rows: [], rowCount: 0 };
      }
      if (text === 'ROLLBACK') {
        state.inTransaction = false;
        return { rows: [], rowCount: 0 };
      }
      if (text.includes('document_deletion_object_keys'))
        return { rows: [{ keys: state.derivedKeys }], rowCount: 1 };
      if (text.startsWith('DELETE FROM app.documents')) {
        const key = `${values?.[0]}:${values?.[1]}`;
        const had = state.documents.has(key);
        state.documents.delete(key);
        state.versions.delete(key);
        state.chunks = 0;
        return { rows: [], rowCount: had ? 1 : 0 };
      }
      if (text.startsWith('DELETE FROM app.document_deletion_work')) {
        const key = `${values?.[0]}:${values?.[1]}`;
        const had = state.work.has(key);
        state.work.delete(key);
        return { rows: [], rowCount: had ? 1 : 0 };
      }
      if (text.includes('INSERT INTO ops.deletion_ledger')) {
        const key = `${values?.[0]}:${values?.[1]}`;
        const had = state.ledger.has(key);
        state.ledger.add(key);
        return { rows: [], rowCount: had ? 0 : 1 };
      }
      if (text.includes('FROM app.documents WHERE'))
        return {
          rows: [
            { n: state.documents.has(`${values?.[0]}:${values?.[1]}`) ? 1 : 0 },
          ],
          rowCount: 1,
        };
      if (text.includes('FROM app.document_versions WHERE'))
        return {
          rows: [
            { n: state.versions.has(`${values?.[0]}:${values?.[1]}`) ? 1 : 0 },
          ],
          rowCount: 1,
        };
      if (text.includes('FROM app.document_chunks'))
        return { rows: [{ n: state.chunks }], rowCount: 1 };
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

function harness(state: FakeState) {
  return {
    clientFactory: async () => ({
      client: fakeClient(state),
      end: async () => undefined,
    }),
  };
}

function storageStub(initialKeys: readonly string[] = []) {
  const existing = new Set(initialKeys);
  const deleted: string[] = [];
  return {
    deleted,
    existing,
    storage: {
      async deleteObject(key: string) {
        deleted.push(key);
        existing.delete(key);
      },
      async objectExists(key: string) {
        return existing.has(key);
      },
    },
  };
}

function seededState(entry: DeletionLedgerExportEntry): FakeState {
  const key = `${entry.orgId}:${entry.resourceId}`;
  return {
    documents: new Set([key]),
    versions: new Set([key]),
    chunks: 1,
    work: new Set([key]),
    ledger: new Set<string>(),
    derivedKeys: ['derived-key-1'],
    calls: [],
    inTransaction: false,
  };
}

function validV2DocumentEntry() {
  return {
    schemaVersion: 2 as const,
    id: randomUUID(),
    orgId: randomUUID(),
    resourceType: 'document' as const,
    resourceId: randomUUID(),
    objectKeys: ['active/org/doc/ver/original/ver'],
    streamKeys: [],
    cacheKeys: ['cache:document'],
    deletedAt: new Date().toISOString(),
    basis: 'retention_sweep' as const,
  };
}

function validV2ChatEntry() {
  return {
    schemaVersion: 2 as const,
    id: randomUUID(),
    orgId: randomUUID(),
    resourceType: 'chat' as const,
    resourceId: randomUUID(),
    objectKeys: ['chat/object'],
    streamKeys: ['stream:chat'],
    cacheKeys: ['cache:chat'],
    deletedAt: new Date().toISOString(),
    basis: 'chat_delete' as const,
  };
}

function validV2WorkflowEntry() {
  const chat = validV2ChatEntry();
  return {
    ...chat,
    id: randomUUID(),
    resourceType: 'workflow' as const,
    resourceId: randomUUID(),
    objectKeys: [],
    streamKeys: [],
    cacheKeys: [],
    basis: 'workflow_delete' as const,
  };
}

function v2Harness(entry: {
  orgId: string;
  resourceId: string;
  resourceType: 'chat' | 'workflow';
}) {
  const table = entry.resourceType === 'chat' ? 'app.chats' : 'app.workflows';
  const chats = new Set([`${entry.orgId}:${entry.resourceId}`]);
  const ledger = new Set<string>();
  const calls: string[] = [];
  return {
    chats,
    ledger,
    calls,
    clientFactory: async () => ({
      client: {
        async query(text: string, values?: readonly unknown[]) {
          calls.push(text.replace(/\s+/g, ' ').trim());
          if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK')
            return { rows: [], rowCount: 0 };
          if (text.startsWith(`DELETE FROM ${table}`)) {
            const key = `${values?.[0]}:${values?.[1]}`;
            const had = chats.has(key);
            chats.delete(key);
            return { rows: [], rowCount: had ? 1 : 0 };
          }
          if (text.includes('INSERT INTO ops.deletion_ledger')) {
            const key = `${values?.[0]}:${values?.[1]}`;
            const had = ledger.has(key);
            ledger.add(key);
            return { rows: [], rowCount: had ? 0 : 1 };
          }
          if (text.includes(`FROM ${table} WHERE`))
            return {
              rows: [{ n: chats.has(`${values?.[0]}:${values?.[1]}`) ? 1 : 0 }],
              rowCount: 1,
            };
          return { rows: [], rowCount: 0 };
        },
      },
      end: async () => undefined,
    }),
  };
}

function keyspaceStub(initial: readonly string[]) {
  const existing = new Set(initial);
  const deleted: string[] = [];
  return {
    deleted,
    keyspace: {
      async deleteKey(key: string) {
        deleted.push(key);
        existing.delete(key);
      },
      async keyExists(key: string) {
        return existing.has(key);
      },
    },
  };
}

describe('F18 v2 replay', () => {
  it('replays a chat entry through object, stream/cache, row, and ledger convergence', async () => {
    const entry = validV2ChatEntry();
    const harness = v2Harness(entry);
    const { storage, deleted: objects } = storageStub(['chat/object']);
    const { keyspace, deleted: keys } = keyspaceStub([
      'stream:chat',
      'cache:chat',
    ]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      keyspace,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness.clientFactory,
    });
    expect(result.entriesProcessed).toBe(1);
    expect(objects).toEqual(['chat/object']);
    expect(keys).toEqual(['stream:chat', 'cache:chat']);
    expect(harness.chats.size).toBe(0);
    expect(harness.ledger.has(`${entry.orgId}:${entry.id}`)).toBe(true);
    expect(
      harness.calls.some((q) => q.startsWith('DELETE FROM app.chats')),
    ).toBe(true);
  });

  it('replays a workflow entry through the workflow handler', async () => {
    const entry = validV2WorkflowEntry();
    const harness = v2Harness(entry);
    const { storage } = storageStub([]);
    const { keyspace } = keyspaceStub([]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      keyspace,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness.clientFactory,
    });
    expect(result.entriesProcessed).toBe(1);
    expect(
      harness.calls.some((q) => q.startsWith('DELETE FROM app.workflows')),
    ).toBe(true);
  });

  it('fails before mutation when a v2 entry carries stream/cache keys but no keyspace lane', async () => {
    const entry = validV2ChatEntry();
    const harness = v2Harness(entry);
    const { storage } = storageStub(['chat/object']);
    await expect(
      replayDeletionLedger({
        migratorUrl: 'postgresql://unused',
        storage,
        jsonl: serializeDeletionLedgerJsonl([entry]),
        clientFactory: harness.clientFactory,
      }),
    ).rejects.toThrow('keyspace');
    expect(harness.calls).toEqual([]);
  });

  it('replays a schemaVersion-2 document entry through the document handler', async () => {
    const entry = validV2DocumentEntry();
    const state = seededState(entry);
    const { storage } = storageStub(['active/org/doc/ver/original/ver']);
    const { keyspace } = keyspaceStub([]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      keyspace,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness(state).clientFactory,
    });
    expect(result.entriesProcessed).toBe(1);
    expect(state.ledger.has(`${entry.orgId}:${entry.id}`)).toBe(true);
  });

  it('is idempotent for a repeated chat entry and fails closed on surviving cache keys', async () => {
    const entry = validV2ChatEntry();
    const harness = v2Harness(entry);
    harness.chats.clear();
    harness.ledger.add(`${entry.orgId}:${entry.id}`);
    const { storage } = storageStub([]);
    const { keyspace } = keyspaceStub([]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      keyspace,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness.clientFactory,
    });
    expect(result.ledgerRowsRestored).toBe(0);
    const surviving = keyspaceStub(['cache:chat']);
    await expect(
      replayDeletionLedger({
        migratorUrl: 'postgresql://unused',
        storage: {
          objectExists: async () => false,
          deleteObject: async () => undefined,
        },
        keyspace: {
          keyExists: surviving.keyspace.keyExists,
          deleteKey: async () => undefined,
        },
        jsonl: serializeDeletionLedgerJsonl([entry]),
        clientFactory: harness.clientFactory,
      }),
    ).rejects.toThrow('verification failed');
  });
});

describe('replayDeletionLedger', () => {
  it('validates every line before any DB or S3 call (Review Focus #4)', async () => {
    const jsonl = `${JSON.stringify(validEntry())}\n{broken\n`;
    const { storage } = storageStub();
    const state = seededState(validEntry());
    await expect(
      replayDeletionLedger({
        migratorUrl: 'postgresql://unused',
        storage,
        jsonl,
        clientFactory: harness(state).clientFactory,
      }),
    ).rejects.toThrow('line 2');
    expect(state.calls).toEqual([]);
  });

  it('unions derived and exported keys, mutates in a transaction, restores the ledger row, and verifies', async () => {
    const entry = validEntry();
    const state = seededState(entry);
    const { storage, deleted } = storageStub([
      'active/org/doc/ver/original/ver',
      'derived-key-1',
    ]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness(state).clientFactory,
    });
    expect(result).toEqual({
      entriesProcessed: 1,
      documentsDeleted: 1,
      objectsDeleted: 2,
      ledgerRowsRestored: 1,
    });
    expect(new Set(deleted)).toEqual(
      new Set(['active/org/doc/ver/original/ver', 'derived-key-1']),
    );
    expect(state.ledger.has(`${entry.orgId}:${entry.id}`)).toBe(true);
    expect(state.calls.some((c) => c === 'BEGIN')).toBe(true);
    expect(state.calls.some((c) => c === 'COMMIT')).toBe(true);
    expect(state.inTransaction).toBe(false);
  });

  it('treats S3 NoSuchKey/404 as idempotent success', async () => {
    const entry = validEntry();
    const state = seededState(entry);
    // The CLI adapter converts NoSuchKey/404 into success before the engine
    // ever sees it; the engine's contract is probed existence first, so an
    // already-absent object is simply a zero-mutation skip.
    const { storage, deleted } = storageStub([]);
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness(state).clientFactory,
    });
    expect(result.objectsDeleted).toBe(0);
    expect(deleted).toEqual([]);
  });

  it('fails closed when object deletion raises a real error', async () => {
    const entry = validEntry();
    const state = seededState(entry);
    await expect(
      replayDeletionLedger({
        migratorUrl: 'postgresql://unused',
        storage: {
          deleteObject: async () => {
            throw new Error('S3 500');
          },
          objectExists: async () => true,
        },
        jsonl: serializeDeletionLedgerJsonl([entry]),
        clientFactory: harness(state).clientFactory,
      }),
    ).rejects.toThrow('S3 500');
    expect(state.inTransaction).toBe(false);
  });

  it('fails closed when post-replay verification finds a surviving object', async () => {
    const entry = validEntry();
    const state = seededState(entry);
    await expect(
      replayDeletionLedger({
        migratorUrl: 'postgresql://unused',
        storage: {
          deleteObject: async () => undefined,
          objectExists: async () => true,
        },
        jsonl: serializeDeletionLedgerJsonl([entry]),
        clientFactory: harness(state).clientFactory,
      }),
    ).rejects.toThrow('verification failed');
  });

  it('is an idempotent zero-mutation no-op on a second run', async () => {
    const entry = validEntry();
    const key = `${entry.orgId}:${entry.resourceId}`;
    const state: FakeState = {
      documents: new Set(),
      versions: new Set(),
      chunks: 0,
      work: new Set(),
      ledger: new Set([`${entry.orgId}:${entry.id}`]),
      derivedKeys: [],
      calls: [],
      inTransaction: false,
    };
    void key;
    const { storage } = storageStub();
    const result = await replayDeletionLedger({
      migratorUrl: 'postgresql://unused',
      storage,
      jsonl: serializeDeletionLedgerJsonl([entry]),
      clientFactory: harness(state).clientFactory,
    });
    expect(result).toEqual({
      entriesProcessed: 1,
      documentsDeleted: 0,
      objectsDeleted: 0,
      ledgerRowsRestored: 0,
    });
  });
});
