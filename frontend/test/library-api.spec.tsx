import { describe, expect, it, vi } from 'vitest';
import {
  createLibraryClient,
  LibraryClientError,
} from '../src/lib/library-api';

const folderId = '33333333-3333-4333-8333-333333333333';
const userId = '55555555-5555-4555-8555-555555555555';
const documentId = '44444444-4444-4444-8444-444444444444';
const now = '2026-12-08T10:00:00.000Z';

const folder = {
  id: folderId,
  parentId: null,
  name: 'Precedents',
  createdByUserId: userId,
  directDocumentCount: 2,
  createdAt: now,
  updatedAt: now,
};

const treeDocument = {
  id: documentId,
  projectId: null,
  displayName: 'Perjanjian Sewa.pdf',
  versionCount: 1,
  currentVersion: null,
  uploadedByUserId: userId,
  uploadedByName: 'Dewi Lestari',
  createdAt: now,
  updatedAt: now,
  libraryScope: 'personal',
  libraryKind: 'files',
  libraryOwnerUserId: userId,
  folderId,
};

const level = {
  folders: [folder],
  documents: { items: [treeDocument], pageInfo: { nextCursor: null } },
  breadcrumbs: [],
  folder: null,
};

const searchDocument = {
  id: documentId,
  projectId: null,
  displayName: 'Perjanjian Sewa.pdf',
  versionCount: 1,
  currentVersion: null,
  uploadedByUserId: userId,
  uploadedByName: 'Dewi Lestari',
  createdAt: now,
  updatedAt: now,
  folderId,
};

const fetchReturning = (body: unknown, init?: ResponseInit) =>
  vi.fn(
    async () => new Response(JSON.stringify(body), { status: 200, ...init }),
  );

describe('library API client', () => {
  it('rejects non-same-origin base URLs', () => {
    expect(() =>
      createLibraryClient({ baseUrl: 'https://evil.example/api' }),
    ).toThrow('same-origin');
    expect(() =>
      createLibraryClient({ baseUrl: '//evil.example/api' }),
    ).toThrow('same-origin');
  });

  it('reads a folder level with folder, cursor, and limit query parameters', async () => {
    const fetcher = fetchReturning(level);
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const result = await client.treeLevel('personal', 'files', {
      folderId,
      sort: 'uploaded',
      cursor: 'cursor-1',
      limit: 20,
    });
    expect(fetcher).toHaveBeenCalledWith(
      `/api/library/personal/files/folders?folderId=${folderId}&sort=uploaded&cursor=cursor-1&limit=20`,
      expect.objectContaining({
        credentials: 'same-origin',
        cache: 'no-store',
      }),
    );
    expect(result).toEqual(level);
  });

  it('omits absent folder-list parameters instead of serializing undefined', async () => {
    const fetcher = fetchReturning(level);
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    await client.treeLevel('firm', 'templates', {});
    expect(fetcher).toHaveBeenCalledWith(
      '/api/library/firm/templates/folders',
      expect.anything(),
    );
  });

  it('creates a root folder with a POST and validates the returned folder', async () => {
    const fetcher = fetchReturning(folder, { status: 201 });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const created = await client.createFolder('personal', 'files', {
      name: 'Precedents',
    });
    expect(fetcher).toHaveBeenCalledWith(
      '/api/library/personal/files/folders',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Precedents' }),
      }),
    );
    expect(created).toEqual(folder);
  });

  it('renames a folder with a PATCH to the folder resource', async () => {
    const fetcher = fetchReturning(folder);
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    await client.renameFolder('personal', 'files', folderId, {
      name: 'Precedents',
    });
    expect(fetcher).toHaveBeenCalledWith(
      `/api/library/personal/files/folders/${folderId}`,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ name: 'Precedents' }),
      }),
    );
  });

  it('searches collection-wide documents with query, type, cursor, and limit', async () => {
    const fetcher = fetchReturning({
      items: [searchDocument],
      pageInfo: { nextCursor: null },
    });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const result = await client.searchDocuments('firm', 'templates', {
      query: 'sewa',
      type: 'word',
      cursor: 'cursor-2',
      limit: 50,
    });
    expect(fetcher).toHaveBeenCalledWith(
      '/api/library/firm/templates/documents?query=sewa&type=word&cursor=cursor-2&limit=50',
      expect.anything(),
    );
    expect(result.items).toEqual([searchDocument]);
  });

  it('rejects malformed success payloads instead of trusting the wire', async () => {
    const fetcher = fetchReturning({ folders: 'wrong' });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    await expect(client.treeLevel('personal', 'files', {})).rejects.toThrow(
      'valid library response',
    );
  });

  it('carries typed backend refusal codes and statuses', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'folder_depth_exceeded',
              message:
                'The folder hierarchy already reaches the maximum depth.',
            },
          }),
          { status: 422 },
        ),
    );
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const failure = await client
      .createFolder('personal', 'files', {
        parentId: folderId,
        name: 'Too deep',
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LibraryClientError);
    expect((failure as LibraryClientError).code).toBe('folder_depth_exceeded');
    expect((failure as LibraryClientError).status).toBe(422);
  });
});
