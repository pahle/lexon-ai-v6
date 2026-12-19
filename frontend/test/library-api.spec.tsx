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

  it('moves documents and folders through the in-container bulk routes', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(
        JSON.stringify({ succeeded: [documentId], refused: [] }),
        { status: 200 },
      );
    });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const input = { ids: [documentId], targetFolderId: folderId };
    await client.moveDocuments('personal', 'files', input);
    await client.moveFolders('firm', 'templates', input);
    expect(calls).toEqual([
      {
        url: '/api/library/personal/files/documents/move',
        method: 'POST',
        body: input,
      },
      {
        url: '/api/library/firm/templates/folders/move',
        method: 'POST',
        body: input,
      },
    ]);
  });

  it('copies library documents into a matter target and validates per-item outcomes', async () => {
    const newDocumentId = '44444444-4444-4444-8444-444444444446';
    const newVersionId = '44444444-4444-4444-8444-444444444447';
    const refusedId = '44444444-4444-4444-8444-444444444448';
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            succeeded: [
              {
                documentId,
                newDocumentId,
                newDocumentVersionId: newVersionId,
              },
            ],
            refused: [
              { documentId: refusedId, reason: 'target_not_accessible' },
            ],
          }),
          { status: 200 },
        ),
    );
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const input = {
      documentIds: [documentId, refusedId],
      targetProjectId: '11111111-1111-4111-8111-111111111111',
      targetFolderId: folderId,
    };
    const result = await client.copyDocuments('personal', 'templates', input);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/library/personal/templates/documents/copy',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
    expect(result.refused).toEqual([
      { documentId: refusedId, reason: 'target_not_accessible' },
    ]);
  });


  it('creates, completes, and cancels collection upload sessions on the library routes', async () => {
    const sessionId = '66666666-6666-4666-8666-666666666666';
    const fileId = '77777777-7777-4777-8777-777777777777';
    const session = {
      id: sessionId,
      projectId: null,
      folderId: null,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: userId,
      state: 'open',
      files: [
        {
          id: fileId,
          name: 'NDA.pdf',
          mediaType: 'application/pdf',
          sizeBytes: 12,
          sha256: 'a'.repeat(64),
          state: 'pending',
          refusalReason: null,
          targetDocumentId: null,
          documentId: null,
          documentVersionId: null,
          uploadUrl: 'https://objects.example/upload',
        },
      ],
      expiresAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const completedFile = {
      ...session.files[0],
      state: 'completed',
      documentId,
      documentVersionId: '88888888-8888-4888-8888-888888888888',
    };
    delete completedFile.uploadUrl;
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (String(url).endsWith('/complete'))
        return new Response(JSON.stringify(completedFile), { status: 200 });
      if (String(url).endsWith('/cancel'))
        return new Response(null, { status: 204 });
      return new Response(JSON.stringify(session), { status: 201 });
    });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const input = {
      files: [
        {
          fileId,
          name: 'NDA.pdf',
          mediaType: 'application/pdf' as const,
          sizeBytes: 12,
          sha256: 'a'.repeat(64),
          duplicateAction: 'keep_both' as const,
        },
      ],
    };
    await client.createUploadSession('personal', 'files', input);
    await client.completeUploadFile('personal', 'files', sessionId, fileId);
    await client.cancelUploadSession('personal', 'files', sessionId);
    expect(calls).toEqual([
      {
        url: '/api/library/personal/files/upload-sessions',
        method: 'POST',
        body: input,
      },
      {
        url: `/api/library/personal/files/upload-sessions/${sessionId}/files/${fileId}/complete`,
        method: 'POST',
        body: null,
      },
      {
        url: `/api/library/personal/files/upload-sessions/${sessionId}/cancel`,
        method: 'POST',
        body: null,
      },
    ]);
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

describe('library delete and preset API client', () => {
  it('reads exact folder delete counts and confirms them with the cascade delete body', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if ((init?.method ?? 'GET') === 'DELETE')
        return new Response(null, { status: 204 });
      return new Response(
        JSON.stringify({ folderCount: 3, documentCount: 17 }),
        { status: 200 },
      );
    });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const counts = await client.folderDeleteCounts(
      'personal',
      'files',
      folderId,
    );
    await client.deleteFolder('personal', 'files', folderId, counts);
    expect(counts).toEqual({ folderCount: 3, documentCount: 17 });
    expect(calls).toEqual([
      {
        url: `/api/library/personal/files/folders/${folderId}/delete-counts`,
        method: 'GET',
        body: null,
      },
      {
        url: `/api/library/personal/files/folders/${folderId}`,
        method: 'DELETE',
        body: { folderCount: 3, documentCount: 17 },
      },
    ]);
  });

  it('bulk-deletes library documents and validates per-item refusals', async () => {
    const body = {
      succeeded: [documentId],
      refused: [
        {
          id: '44444444-4444-4444-8444-444444444446',
          reason: 'not_found',
        },
      ],
    };
    const fetcher = fetchReturning(body);
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    const result = await client.deleteDocuments('firm', 'templates', {
      ids: [documentId, '44444444-4444-4444-8444-444444444446'],
    });
    expect(fetcher).toHaveBeenCalledWith(
      '/api/library/firm/templates/documents/delete',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.refused[0]?.reason).toBe('not_found');
  });

  it('reads the preset catalog and imports a preset into a templates collection', async () => {
    const preset = {
      id: 'nda',
      title: 'Perjanjian Kerahasiaan Template',
      fileName: 'nda-template.docx',
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 1047,
      sha256: 'ab'.repeat(32),
    };
    const imported = {
      documentId,
      documentVersionId: '44444444-4444-4444-8444-444444444447',
    };
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(
        JSON.stringify(
          (init?.method ?? 'GET') === 'POST' ? imported : { items: [preset] },
        ),
        { status: (init?.method ?? 'GET') === 'POST' ? 201 : 200 },
      );
    });
    const client = createLibraryClient({ baseUrl: '/api', fetch: fetcher });
    expect(await client.presets()).toEqual({ items: [preset] });
    const result = await client.importPreset('nda', {
      targetLibraryScope: 'personal',
      targetLibraryKind: 'templates',
    });
    expect(result).toEqual(imported);
    expect(calls).toEqual([
      { url: '/api/library/presets', method: 'GET', body: null },
      {
        url: '/api/library/presets/nda/import',
        method: 'POST',
        body: {
          targetLibraryScope: 'personal',
          targetLibraryKind: 'templates',
        },
      },
    ]);
  });
});
