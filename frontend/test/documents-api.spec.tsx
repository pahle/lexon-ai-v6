// F7 task 11 — documents client contract. The client is the single fetch
// layer for the matter documents UI: keyset list with weak-ETag
// conditionals, detail/versions, mutations, upload sessions, and the
// download URL builder. Wire shapes are validated against the shared
// contracts — a malformed page is an error, never a silent empty table.
import { afterEach, expect, it, vi } from 'vitest';
import type { DocumentPage, DocumentUploadSession } from '@lexon/contracts';
import { createDocumentsClient } from '../src/lib/documents-api';

const projectId = '11111111-1111-4111-8111-111111111111';
const documentId = '22222222-2222-4222-8222-222222222222';
const versionId = '33333333-3333-4333-8333-333333333333';
const sessionId = '44444444-4444-4444-8444-444444444444';
const fileId = '55555555-5555-4555-8555-555555555555';

const page: DocumentPage = {
  items: [
    {
      id: documentId,
      projectId,
      displayName: 'contract.pdf',
      versionCount: 1,
      currentVersion: null,
      uploadedByUserId: '77777777-7777-4777-8777-777777777777',
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T09:00:00.000Z',
    },
  ],
  pageInfo: { nextCursor: null },
};

const session: DocumentUploadSession = {
  id: sessionId,
  projectId,
  state: 'open',
  files: [
    {
      id: fileId,
      name: 'contract.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 128,
      sha256: 'ab'.repeat(32),
      state: 'pending',
      refusalReason: null,
      targetDocumentId: null,
      documentId: null,
      documentVersionId: null,
      uploadUrl: 'http://seaweed.test/bucket/quarantine/key?X-Amz-Signature=x',
    },
  ],
  expiresAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetch = vi.fn((url: unknown, init?: RequestInit) =>
    Promise.resolve(handler(String(url), init)),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function json(body: unknown, init?: { status?: number; etag?: string }) {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: {
      'content-type': 'application/json',
      ...(init?.etag ? { etag: init.etag } : {}),
    },
  });
}

it('enforces the same-origin baseUrl discipline', () => {
  expect(() =>
    createDocumentsClient({ baseUrl: 'https://evil.test' }),
  ).toThrow();
  expect(() => createDocumentsClient({ baseUrl: '//evil.test' })).toThrow();
});

it('lists with query parameters and returns the page with its ETag', async () => {
  const fetch = stubFetch(() => json(page, { etag: 'W/"lp.1"' }));
  const client = createDocumentsClient({ baseUrl: '/api' });
  const result = await client.list(projectId, {
    query: 'contract',
    sort: 'name',
    limit: 25,
    cursor: 'cur-1',
  });
  const url = String(fetch.mock.calls[0]![0]);
  expect(url).toBe(
    `/api/projects/${projectId}/documents?query=contract&sort=name&limit=25&cursor=cur-1`,
  );
  expect(result).toEqual({ notModified: false, page, etag: 'W/"lp.1"' });
});

it('sends If-None-Match when known and answers notModified on 304', async () => {
  stubFetch(
    () => new Response(null, { status: 304, headers: { etag: 'W/"lp.1"' } }),
  );
  const client = createDocumentsClient({ baseUrl: '/api' });
  const result = await client.list(projectId, {}, { ifNoneMatch: 'W/"lp.1"' });
  expect(result).toEqual({ notModified: true, etag: 'W/"lp.1"' });
});

it('omits the If-None-Match header when no tag is supplied', async () => {
  const fetch = stubFetch(() => json(page, { etag: 'W/"lp.2"' }));
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.list(projectId, {});
  const init = fetch.mock.calls[0]![1] as RequestInit | undefined;
  expect(new Headers(init?.headers).get('if-none-match')).toBeNull();
});

it('fetches detail and versions with exact paths', async () => {
  const urls: string[] = [];
  stubFetch((url) => {
    urls.push(url);
    if (url.endsWith('/versions'))
      return json({ items: [], pageInfo: { nextCursor: null } });
    return json(page.items[0]);
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.detail(projectId, documentId);
  await client.versions(projectId, documentId);
  expect(urls).toEqual([
    `/api/projects/${projectId}/documents/${documentId}`,
    `/api/projects/${projectId}/documents/${documentId}/versions`,
  ]);
});

it('renames, retries, and deletes through the mutation routes', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  stubFetch((url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json(page.items[0]);
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.rename(projectId, documentId, { displayName: 'renamed.pdf' });
  await client.retry(projectId, documentId, {});
  await client.retry(projectId, documentId, { versionId });
  await client.delete(projectId, documentId);
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/documents/${documentId}`,
      method: 'PATCH',
      body: { displayName: 'renamed.pdf' },
    },
    {
      url: `/api/projects/${projectId}/documents/${documentId}/retry`,
      method: 'POST',
      body: {},
    },
    {
      url: `/api/projects/${projectId}/documents/${documentId}/retry`,
      method: 'POST',
      body: { versionId },
    },
    {
      url: `/api/projects/${projectId}/documents/${documentId}`,
      method: 'DELETE',
      body: null,
    },
  ]);
});

it('force-releases an editor lock through the exact owner route', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  stubFetch((url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json({ ok: true });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  expect(client.forceReleaseEditorLock).toBeTypeOf('function');
  await client.forceReleaseEditorLock(projectId, documentId);
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/documents/${documentId}/editor/lock/force-release`,
      method: 'POST',
      body: null,
    },
  ]);
});

it('builds editor export URLs on the API base path', () => {
  const client = createDocumentsClient({ baseUrl: '/api' });
  expect(client.editorExportUrl(projectId, documentId, 'pdf')).toBe(
    `/api/projects/${projectId}/documents/${documentId}/editor/export?format=pdf`,
  );
  expect(client.editorExportUrl(projectId, documentId, 'docx')).toBe(
    `/api/projects/${projectId}/documents/${documentId}/editor/export?format=docx`,
  );
});

it('restores, renames, and deletes immutable editor versions through exact routes', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  stubFetch((url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json(
      init?.method === 'POST' && url.endsWith('/restore')
        ? {
            versionId,
            sha256: 'ab'.repeat(32),
            sizeBytes: 128,
            createdAt: '2026-12-01T09:00:00.000Z',
          }
        : {},
    );
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.restoreEditorVersion(projectId, documentId, versionId);
  await client.renameEditorVersion(projectId, documentId, versionId, {
    originalFileName: 'contract-redline.docx',
  });
  await client.deleteEditorVersion(projectId, documentId, versionId);
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/documents/${documentId}/editor/versions/${versionId}/restore`,
      method: 'POST',
      body: null,
    },
    {
      url: `/api/projects/${projectId}/documents/${documentId}/editor/versions/${versionId}/rename`,
      method: 'POST',
      body: { originalFileName: 'contract-redline.docx' },
    },
    {
      url: `/api/projects/${projectId}/documents/${documentId}/editor/versions/${versionId}`,
      method: 'DELETE',
      body: null,
    },
  ]);
});

it('reads matter folder tree levels and creates folders for the move picker', async () => {
  const folderId = '66666666-6666-4666-8666-666666666666';
  const level = {
    folder: null,
    breadcrumbs: [],
    folders: [
      {
        id: folderId,
        parentId: null,
        name: 'Evidence',
        directDocumentCount: 3,
        createdByUserId: '77777777-7777-4777-8777-777777777777',
        createdAt: '2026-12-01T09:00:00.000Z',
        updatedAt: '2026-12-01T09:00:00.000Z',
      },
    ],
    documents: { items: [], pageInfo: { nextCursor: null } },
  };
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  stubFetch((url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json(init?.method === 'POST' ? level.folders[0] : level, {
      status: init?.method === 'POST' ? 201 : 200,
    });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.folderTree(projectId, { folderId, limit: 100 });
  await client.createFolder(projectId, { name: 'Evidence' });
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/folders?folderId=${folderId}&limit=100`,
      method: 'GET',
      body: null,
    },
    {
      url: `/api/projects/${projectId}/folders`,
      method: 'POST',
      body: { name: 'Evidence' },
    },
  ]);
});

it('moves matter documents through the bulk in-container route', async () => {
  const targetFolderId = '66666666-6666-4666-8666-666666666666';
  const payload = { ids: [documentId], targetFolderId };
  const fetch = stubFetch((url, init) => {
    expect(url).toBe(`/api/projects/${projectId}/documents/move`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(payload);
    return json({ succeeded: [documentId], refused: [] });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  const result = await client.moveDocuments(projectId, payload);
  expect(result.succeeded).toEqual([documentId]);
  expect(fetch).toHaveBeenCalledOnce();
});

it('creates an upload session with validated file manifests', async () => {
  const fetch = stubFetch(() => json(session, { status: 201 }));
  const client = createDocumentsClient({ baseUrl: '/api' });
  const manifest = {
    files: [
      {
        fileId,
        name: 'contract.pdf',
        mediaType: 'application/pdf' as const,
        sizeBytes: 128,
        sha256: 'ab'.repeat(32),
        duplicateAction: 'keep_both' as const,
      },
    ],
  };
  const created = await client.createUploadSession(projectId, manifest);
  expect(created).toEqual(session);
  const init = fetch.mock.calls[0]![1] as RequestInit;
  expect(fetch.mock.calls[0]![0]).toBe(
    `/api/projects/${projectId}/upload-sessions`,
  );
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual(manifest);
});

it('completes files and cancels sessions through exact routes', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  stubFetch((url, init) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    // The complete route returns the completed FILE entry — never the
    // session; the integration spec pins completed.state/documentId.
    if (url.endsWith('/complete'))
      return json({ ...session.files[0]!, uploadUrl: undefined });
    return json(session);
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await client.completeUploadFile(projectId, sessionId, fileId);
  await client.cancelUploadSession(projectId, sessionId);
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/upload-sessions/${sessionId}/files/${fileId}/complete`,
      method: 'POST',
    },
    {
      url: `/api/projects/${projectId}/upload-sessions/${sessionId}/cancel`,
      method: 'POST',
    },
  ]);
});

it('builds download and content URLs without fetching', () => {
  const client = createDocumentsClient({ baseUrl: '/api' });
  expect(client.downloadUrl(projectId, documentId, 2)).toBe(
    `/api/projects/${projectId}/documents/${documentId}/versions/2/download`,
  );
  expect(client.contentUrl(projectId, documentId, 1)).toBe(
    `/api/projects/${projectId}/documents/${documentId}/versions/1/content`,
  );
});

it('maps error responses to typed client errors with the status', async () => {
  stubFetch(
    () =>
      new Response(JSON.stringify({ error: { code: 'ORG_FORBIDDEN' } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const client = createDocumentsClient({ baseUrl: '/api' });
  await expect(client.detail(projectId, documentId)).rejects.toMatchObject({
    status: 403,
  });
});

it('reads exact matter folder delete counts, confirms cascade delete, bulk-deletes documents, and moves folders', async () => {
  const folderId = '66666666-6666-4666-8666-666666666667';
  const targetFolderId = '66666666-6666-4666-8666-666666666666';
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  stubFetch((url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const method = init?.method ?? 'GET';
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.endsWith('/delete-counts'))
      return json({ folderCount: 2, documentCount: 7 });
    return json({ succeeded: [documentId], refused: [] });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  const counts = await client.folderDeleteCounts(projectId, folderId);
  await client.deleteFolder(projectId, folderId, counts);
  await client.deleteDocuments(projectId, { ids: [documentId] });
  await client.moveFolders(projectId, {
    ids: [folderId],
    targetFolderId,
  });
  expect(calls).toEqual([
    {
      url: `/api/projects/${projectId}/folders/${folderId}/delete-counts`,
      method: 'GET',
      body: null,
    },
    {
      url: `/api/projects/${projectId}/folders/${folderId}`,
      method: 'DELETE',
      body: { folderCount: 2, documentCount: 7 },
    },
    {
      url: `/api/projects/${projectId}/documents/delete`,
      method: 'POST',
      body: { ids: [documentId] },
    },
    {
      url: `/api/projects/${projectId}/folders/move`,
      method: 'POST',
      body: { ids: [folderId], targetFolderId },
    },
  ]);
});

it('opens the editor and validates the wire metadata', async () => {
  const metadata = {
    documentId,
    documentName: 'library-ai-edit-flow.docx',
    currentVersionId: versionId,
    currentVersionNumber: 2,
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    access: 'editor',
    lock: null,
    draft: null,
  };
  const fetch = stubFetch(() => json(metadata));
  const client = createDocumentsClient({ baseUrl: '/api' });
  await expect(client.openEditor(projectId, documentId)).resolves.toEqual(
    metadata,
  );
  expect(String(fetch.mock.calls[0]![0])).toBe(
    `/api/projects/${projectId}/documents/${documentId}/editor`,
  );
});

it('saves draft and version bytes with metadata in the query string', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  stubFetch((url, init) => {
    calls.push({ url, ...(init ? { init } : {}) });
    if (url.includes('/editor/versions'))
      return json({
        versionId,
        sha256: 'a'.repeat(64),
        sizeBytes: 3,
        createdAt: '2026-12-16T00:00:00.000Z',
      });
    return json({ ok: true });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  const bytes = new Uint8Array([1, 2, 3]);
  const input = {
    baseVersionId: versionId,
    sha256: 'a'.repeat(64),
    sizeBytes: 3,
    bytes,
  };
  await client.saveEditorDraft(projectId, documentId, input);
  await client.saveEditorVersion(projectId, documentId, {
    ...input,
    conflictBranch: true,
    branchLabel: 'Conflict branch',
  });
  expect(calls[0]!.url).toContain('/editor/draft?');
  expect(calls[0]!.url).toContain(`baseVersionId=${versionId}`);
  expect(calls[0]!.init?.method).toBe('PUT');
  expect(calls[0]!.init?.body).toBe(bytes);
  expect(calls[1]!.url).toContain('conflictBranch=true');
  expect(calls[1]!.url).toContain('branchLabel=Conflict+branch');
  expect(calls[1]!.init?.method).toBe('PUT');
});

it('downloads draft bytes as bytes rather than JSON', async () => {
  stubFetch(() => new Response(new Uint8Array([9, 8]), { status: 200 }));
  const client = createDocumentsClient({ baseUrl: '/api' });
  await expect(
    client.downloadEditorDraft(projectId, documentId),
  ).resolves.toEqual(new Uint8Array([9, 8]));
});

it('lists editor edits and posts idempotent edit decisions with validated payloads', async () => {
  const editId = '66666666-6666-4666-8666-666666666666';
  const anchor = {
    v: 1,
    partName: '/word/document.xml',
    revisions: [
      {
        kind: 'insert',
        id: '12',
        author: 'Lexon AI',
        date: '2026-12-16T09:31:00.000Z',
        startParagraphId: 'p1',
        startOffset: 4,
        endParagraphId: 'p1',
        endOffset: 24,
      },
    ],
  };
  const card = {
    editId,
    status: 'pending',
    reasonSummary: 'Align the warranty wording.',
    revisionAnchor: anchor,
    decidedByUserId: null,
    decidedAt: null,
    createdAt: '2026-12-16T09:31:00.000Z',
    sourceVersionId: versionId,
    resultVersionId: '77777777-7777-4777-8777-777777777777',
    runId: '88888888-8888-4888-8888-888888888888',
  };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  stubFetch((url, init) => {
    calls.push({ url, ...(init ? { init } : {}) });
    if (url.endsWith('/edits')) return json({ edits: [card] });
    return json({
      editId,
      status: 'accepted',
      decision: 'accept',
      decidedAt: '2026-12-16T10:00:00.000Z',
      revisionAnchor: anchor,
    });
  });
  const client = createDocumentsClient({ baseUrl: '/api' });
  await expect(client.listEditorEdits(projectId, documentId)).resolves.toEqual({
    edits: [card],
  });
  const result = await client.decideEditorEdit(projectId, documentId, editId, {
    decision: 'accept',
  });
  expect(result.status).toBe('accepted');
  expect(calls[0]?.url).toBe(
    `/api/projects/${projectId}/documents/${documentId}/editor/edits`,
  );
  expect(calls[1]?.url).toBe(
    `/api/projects/${projectId}/documents/${documentId}/editor/edits/${editId}/decision`,
  );
  expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
    decision: 'accept',
  });
});
