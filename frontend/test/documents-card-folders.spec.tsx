import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FolderTreeLevel } from '@lexon/contracts';
import { DocumentsCard } from '../src/components/matters/documents/documents-card';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render, settle, settleUntil } from './render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const userId = '55555555-5555-4555-8555-555555555555';
const folderId = '33333333-3333-4333-8333-333333333333';
const docId = '44444444-4444-4444-8444-444444444444';
const now = '2026-12-08T10:00:00.000Z';
const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  parentId,
  name,
  directDocumentCount: 1,
  createdByUserId: userId,
  createdAt: now,
  updatedAt: now,
});
const documentRow = (id: string, name: string) => ({
  id,
  projectId,
  displayName: name,
  versionCount: 1,
  currentVersion: null,
  uploadedByUserId: userId,
  uploadedByName: 'Dewi Lestari',
  createdAt: now,
  updatedAt: now,
  folderId: null,
  libraryScope: null,
  libraryKind: null,
  libraryOwnerUserId: null,
});
function level(folderIdValue?: string): FolderTreeLevel {
  const inside = folderIdValue === folderId;
  return {
    folder: inside ? folder(folderId, 'Pleadings') : null,
    breadcrumbs: inside ? [folder(folderId, 'Pleadings')] : [],
    folders: inside ? [] : [folder(folderId, 'Pleadings')],
    documents: {
      items: [
        documentRow(
          inside ? '44444444-4444-4444-8444-444444444445' : docId,
          inside ? 'Inside.pdf' : 'Root.pdf',
        ),
      ],
      pageInfo: { nextCursor: null },
    },
  };
}
function client(over: Partial<DocumentsApi> = {}): DocumentsApi {
  return {
    list: vi.fn(async () => ({
      page: { items: [], pageInfo: { nextCursor: null } },
      etag: null,
      notModified: false,
    })),
    folderTree: vi.fn(async (_project: string, input?: { folderId?: string }) =>
      level(input?.folderId),
    ),
    createFolder: vi.fn(async (_project: string, input: { name: string }) =>
      folder('66666666-6666-4666-8666-666666666666', input.name),
    ),
    moveDocuments: vi.fn(async () => ({ succeeded: [docId], refused: [] })),
    moveFolders: vi.fn(async () => ({ succeeded: [], refused: [] })),
    folderDeleteCounts: vi.fn(async () => ({
      folderCount: 2,
      documentCount: 7,
    })),
    deleteFolder: vi.fn(async () => undefined),
    deleteDocuments: vi.fn(async () => ({ succeeded: [docId], refused: [] })),
    downloadUrl: vi.fn(() => '/download'),
    ...over,
  } as unknown as DocumentsApi;
}
async function show(api = client()) {
  const onFolderChange = vi.fn();
  const view = await render(
    <DocumentsCard
      client={api}
      projectId={projectId}
      access="owner"
      userId={userId}
      onFolderChange={onFolderChange}
    />,
  );
  await settleUntil(
    () => view.container.textContent?.includes('Root.pdf') === true,
  );
  return Object.assign(view, { onFolderChange });
}
const click = async (el: Element | null) => {
  if (!el) throw new Error('missing element');
  await act(async () =>
    el.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    ),
  );
  await settle();
};
const buttonText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].findLast(
    (el) => el.textContent?.trim() === text,
  ) ?? null;
afterEach(() => {
  document.body.innerHTML = '';
});

it('renders folder rows before matter documents and navigates into a folder with breadcrumbs', async () => {
  const api = client();
  const view = await show(api);
  const onFolderChange = view.onFolderChange;
  expect(api.folderTree).toHaveBeenCalledWith(
    projectId,
    expect.objectContaining({}),
    expect.anything(),
  );
  expect(view.container.textContent).toContain('Pleadings');
  expect(view.container.querySelector('[data-matter-folders]')).not.toBeNull();
  await click(
    view.container.querySelector(`[data-row-id="folder-${folderId}"]`),
  );
  await settleUntil(
    () => view.container.textContent?.includes('Inside.pdf') === true,
  );
  expect(api.folderTree).toHaveBeenCalledWith(
    projectId,
    expect.objectContaining({ folderId }),
    expect.anything(),
  );
  expect(
    view.container.querySelector('[aria-label="Matter folder breadcrumbs"]')
      ?.textContent,
  ).toContain('Pleadings');
  expect(view.container.textContent).not.toContain('Root.pdf');
  expect(onFolderChange).toHaveBeenCalledWith(folderId);
  await view.unmount();
});

it('breadcrumb navigation returns to the matter root and handles a concurrently missing folder notice', async () => {
  const folderTree = vi.fn(
    async (_project: string, input?: { folderId?: string }) =>
      input?.folderId === folderId
        ? { ...level(), notice: 'folder_not_found' as const }
        : level(),
  );
  const api = client({ folderTree });
  const view = await show(api);
  await click(
    view.container.querySelector(`[data-row-id="folder-${folderId}"]`),
  );
  await settleUntil(
    () =>
      view.container.textContent?.includes(
        'That folder is no longer available',
      ) === true,
  );
  expect(view.container.textContent).toContain('Root.pdf');
  await view.unmount();
});

it('drags a document row onto a folder row through the existing move contract', async () => {
  const api = client();
  const view = await show(api);
  const source = view.container.querySelector(
    `[data-row-id="document-${docId}"]`,
  );
  const target = view.container.querySelector(
    `[data-row-id="folder-${folderId}"]`,
  );
  expect(source?.getAttribute('draggable')).toBe('true');
  const data = { effectAllowed: '', dropEffect: '', setData: vi.fn() };
  const event = (type: string) => {
    const next = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperty(next, 'dataTransfer', { value: data });
    return next;
  };
  await act(async () => {
    source?.dispatchEvent(event('dragstart'));
    target?.dispatchEvent(event('drop'));
  });
  await settle();
  expect(api.moveDocuments).toHaveBeenCalledWith(projectId, {
    ids: [docId],
    targetFolderId: folderId,
  });
  await view.unmount();
});

it('folder deletion in a matter uses fresh exact counts and conflict-safe confirmation', async () => {
  const api = client();
  const view = await show(api);
  await click(
    view.container.querySelector('button[aria-label="Actions for Pleadings"]'),
  );
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === 'Delete folder',
  );
  await click(item ?? null);
  await settleUntil(
    () =>
      document.body.textContent?.includes('2 folders, 7 documents') === true,
  );
  await click(buttonText(document.body, 'Delete permanently'));
  expect(api.deleteFolder).toHaveBeenCalledWith(
    projectId,
    folderId,
    { folderCount: 2, documentCount: 7 },
    expect.anything(),
  );
  await view.unmount();
});


it('bulk moves include selected folders in the move manifest', async () => {
  const api = client();
  const view = await show(api);
  const folderBox = view.container.querySelector(
    `[aria-label="Select folder Pleadings"]`,
  );
  const documentBox = view.container.querySelector(
    `[aria-label="Select Root.pdf"]`,
  );
  await click(folderBox);
  await click(documentBox);
  await settleUntil(
    () => document.body.textContent?.includes('2 selected') === true,
  );
  await click(buttonText(document.body, 'Move to…'));
  await settleUntil(
    () => document.body.textContent?.includes('Move 2 items to…') === true,
  );
  await view.unmount();
});

it('drag-and-drop move refusals and request failures are announced', async () => {
  const { toast } = await import('sonner');
  const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
  const api = client({
    moveDocuments: vi.fn(async () => ({
      succeeded: [],
      refused: [{ id: docId, reason: 'not_found' as const }],
    })),
  });
  const view = await show(api);
  const source = view.container.querySelector(
    `[data-row-id="document-${docId}"]`,
  );
  const target = view.container.querySelector(
    `[data-row-id="folder-${folderId}"]`,
  );
  const data = { effectAllowed: '', dropEffect: '', setData: vi.fn() };
  const event = (type: string) => {
    const next = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperty(next, 'dataTransfer', { value: data });
    return next;
  };
  await act(async () => {
    source?.dispatchEvent(event('dragstart'));
    target?.dispatchEvent(event('drop'));
  });
  await settleUntil(() => errorSpy.mock.calls.length > 0);
  expect(errorSpy.mock.calls[0]?.[0]).toContain('could not be moved');
  errorSpy.mockRestore();
  await view.unmount();
});
