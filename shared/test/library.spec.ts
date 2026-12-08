import { describe, expect, test } from 'vitest';
import {
  FolderCreateInputSchema,
  FolderSchema,
  FolderTreeLevelSchema,
  LibraryDocumentSchema,
} from '../src/index.js';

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
    expect(
      FolderSchema.safeParse({ ...folder, objectKey: 'active/secret' }).success,
    ).toBe(false);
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
    expect(
      FolderTreeLevelSchema.safeParse({
        ...level,
        documents: {
          items: [],
          pageInfo: { nextCursor: null },
          objectPrefix: 'active/secret',
        },
      }).success,
    ).toBe(false);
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
    expect(
      LibraryDocumentSchema.safeParse({
        ...document,
        objectKey: 'quarantine/secret',
      }).success,
    ).toBe(false);
  });

  test('folder create input is strict', () => {
    expect(FolderCreateInputSchema.parse({ name: 'Pleadings' })).toEqual({
      name: 'Pleadings',
    });
    expect(
      FolderCreateInputSchema.safeParse({ name: 'x', recursive: true }).success,
    ).toBe(false);
  });
});
