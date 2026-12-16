import { describe, expect, it, vi } from 'vitest';
import { createEditorApi } from '../src/modules/docx-editor/create-editor-api';

const documentId = '44444444-4444-4444-8444-444444444444';
const versionId = '33333333-3333-4333-8333-333333333333';
const editId = '11111111-1111-4111-8111-111111111111';
const now = '2026-12-17T10:00:00.000Z';
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const openResult = {
  documentId,
  documentName: 'library.docx',
  currentVersionId: versionId,
  currentVersionNumber: 4,
  mediaType: docxMedia,
  access: 'owner',
  lock: null,
  draft: null,
};

const basePath = `/api/library/personal/files/documents/${documentId}/editor`;
const jsonResponse = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), { status: 200, ...init });

describe('library editor API binding', () => {
  it('opens the library editor through the container-aware route', async () => {
    const fetcher = vi.fn(async () => jsonResponse(openResult));
    const api = createEditorApi({ basePath, fetch: fetcher });
    await expect(api.openEditor()).resolves.toEqual(openResult);
    expect(fetcher).toHaveBeenCalledWith(
      basePath,
      expect.objectContaining({
        credentials: 'same-origin',
        cache: 'no-store',
      }),
    );
  });

  it('uses the editor content route rather than export for canonical bytes', () => {
    const api = createEditorApi({ basePath, fetch: vi.fn() });
    expect(api.contentUrl(4)).toBe(`${basePath}/content`);
    expect(api.exportUrl('docx')).toBe(`${basePath}/export?format=docx`);
  });

  it('sends binary draft bytes with the optimistic-lock metadata in the query string', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
    const api = createEditorApi({ basePath, fetch: fetcher });
    const bytes = new Uint8Array([1, 2, 3]);
    await api.saveDraft({
      baseVersionId: versionId,
      sha256: 'a'.repeat(64),
      sizeBytes: 3,
      bytes,
    });
    const [url, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `${basePath}/draft?baseVersionId=${versionId}&sha256=${'a'.repeat(64)}&sizeBytes=3`,
    );
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({
      'content-type': 'application/octet-stream',
    });
    expect(new Uint8Array(init.body as ArrayBuffer)).toEqual(bytes);
  });

  it('decides an edit through the library editor edits route', async () => {
    const decision = {
      editId,
      status: 'accepted',
      decision: 'accept',
      decidedAt: now,
      revisionAnchor: {
        v: 1,
        partName: '/word/document.xml',
        revisions: [
          {
            kind: 'insert',
            id: '12',
            author: 'Lexon AI',
            date: now,
            startParagraphId: 'p1',
            startOffset: 0,
            endParagraphId: 'p1',
            endOffset: 3,
          },
        ],
      },
    };
    const fetcher = vi.fn(async () => jsonResponse(decision));
    const api = createEditorApi({ basePath, fetch: fetcher });
    await api.decideEdit(editId, { decision: 'accept' });
    expect(fetcher).toHaveBeenCalledWith(
      `${basePath}/edits/${editId}/decision`,
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
