import { describe, expect, test } from 'vitest';
let uuidCounter = 0;
function randomUUID() {
    uuidCounter += 1;
    return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, '0')}`;
}
import { MOVE_IDS_MAX, MoveInputSchema, MoveRefusalCodeSchema, MoveResultSchema, } from '../src/library.js';
// F7.2 task 4 — move wire contracts. The bulk input is one id list plus a
// nullable target (null is the container root, i.e. remove-from-folder); the
// result accounts for every input id exactly once, so clients can reconcile
// optimistic updates without guessing.
test('move input accepts a bulk id list with a nullable target folder', () => {
    const target = randomUUID();
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    expect(MoveInputSchema.safeParse({ ids, targetFolderId: target }).success).toBe(true);
    expect(MoveInputSchema.safeParse({ ids, targetFolderId: null }).success).toBe(true);
    const parsed = MoveInputSchema.parse({ ids, targetFolderId: null });
    expect(parsed.targetFolderId).toBeNull();
});
test('move input rejects malformed, empty, oversized and duplicate id lists', () => {
    const target = randomUUID();
    const one = randomUUID();
    for (const invalid of [
        { ids: [], targetFolderId: target },
        { ids: [one], targetFolderId: target, extra: true },
        { ids: [one] },
        { ids: ['not-a-uuid'], targetFolderId: target },
        { ids: [one], targetFolderId: 'not-a-uuid' },
        { ids: [one, one], targetFolderId: target },
        {
            ids: Array.from({ length: MOVE_IDS_MAX + 1 }, () => randomUUID()),
            targetFolderId: target,
        },
    ])
        expect(MoveInputSchema.safeParse(invalid).success).toBe(false);
    expect(MoveInputSchema.safeParse({
        ids: Array.from({ length: MOVE_IDS_MAX }, () => randomUUID()),
        targetFolderId: null,
    }).success).toBe(true);
});
test('move refusal vocabulary is closed and the result carries ids only', () => {
    for (const reason of [
        'not_found',
        'forbidden',
        'target_not_accessible',
        'move_cross_container',
        'folder_depth_exceeded',
        'move_cycle',
    ])
        expect(MoveRefusalCodeSchema.safeParse(reason).success).toBe(true);
    for (const reason of ['deleted', 'unknown', 'cross_container', ''])
        expect(MoveRefusalCodeSchema.safeParse(reason).success).toBe(false);
    const id = randomUUID();
    const result = {
        succeeded: [randomUUID(), randomUUID()],
        refused: [{ id, reason: 'move_cycle' }],
    };
    expect(MoveResultSchema.safeParse(result).success).toBe(true);
    for (const invalid of [
        { ...result, succeeded: ['not-a-uuid'] },
        { ...result, refused: [{ id, reason: 'unknown' }] },
        { ...result, refused: [{ id, reason: 'move_cycle', name: 'secret' }] },
        { ...result, counts: 2 },
    ])
        expect(MoveResultSchema.safeParse(invalid).success).toBe(false);
});
import { FolderCreateInputSchema, FolderSchema, FolderTreeLevelSchema, LibraryDocumentSchema, } from '../src/index.js';
const id = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const now = new Date().toISOString();
describe('library folder contracts', () => {
    test('FolderSchema is strict and carries navigation facts only', () => {
        const folder = {
            id,
            parentId: null,
            name: 'Templates',
            directDocumentCount: 0,
            createdByUserId: userId,
            createdAt: now,
            updatedAt: now,
        };
        expect(FolderSchema.parse(folder)).toEqual(folder);
        expect(FolderSchema.safeParse({ ...folder, objectKey: 'active/secret' }).success).toBe(false);
    });
    test('tree levels accept the root fallback notice and reject storage internals', () => {
        const level = {
            folder: null,
            notice: 'folder_not_found',
            breadcrumbs: [],
            folders: [],
            documents: { items: [], pageInfo: { nextCursor: null } },
        };
        expect(FolderTreeLevelSchema.parse(level)).toEqual(level);
        expect(FolderTreeLevelSchema.safeParse({
            ...level,
            documents: {
                items: [],
                pageInfo: { nextCursor: null },
                objectPrefix: 'active/secret',
            },
        }).success).toBe(false);
    });
    test('LibraryDocumentSchema carries folder placement without object keys', () => {
        const document = {
            id,
            projectId: null,
            folderId: '33333333-3333-4333-8333-333333333333',
            libraryScope: 'firm',
            libraryKind: 'templates',
            libraryOwnerUserId: null,
            displayName: 'Retainer template',
            versionCount: 1,
            currentVersion: null,
            uploadedByUserId: userId,
            createdAt: now,
            updatedAt: now,
        };
        expect(LibraryDocumentSchema.parse(document)).toEqual(document);
        expect(LibraryDocumentSchema.safeParse({
            ...document,
            objectKey: 'quarantine/secret',
        }).success).toBe(false);
    });
    test('folder create input is strict', () => {
        expect(FolderCreateInputSchema.parse({ name: 'Pleadings' })).toEqual({
            name: 'Pleadings',
        });
        expect(FolderCreateInputSchema.safeParse({ name: 'x', recursive: true }).success).toBe(false);
    });
});
//# sourceMappingURL=library.spec.js.map