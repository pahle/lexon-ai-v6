import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FolderTreeLevel, ProjectPage } from '@lexon/contracts';
import { LibraryPage } from '../src/components/library/library-page';
import type { DocumentsApi } from '../src/lib/documents-api';
import type { LibraryApi } from '../src/lib/library-api';
import type { MattersApi } from '../src/lib/matters-api';
import { render, settle, settleUntil } from './render';

const userId = '55555555-5555-4555-8555-555555555555';
const folderA = '33333333-3333-4333-8333-333333333333';
const folderB = '33333333-3333-4333-8333-333333333334';
const docA = '44444444-4444-4444-8444-444444444444';
const docB = '44444444-4444-4444-8444-444444444445';
const projectId = '11111111-1111-4111-8111-111111111111';
const now = '2026-12-08T10:00:00.000Z';

const folder = (id: string, name: string, count = 1) => ({
  id,
  parentId: null,
  name,
  directDocumentCount: count,
  createdByUserId: userId,
  createdAt: now,
  updatedAt: now,
});
const libraryDocument = (id: string, name: string) => ({
  id,
  projectId: null,
  displayName: name,
  versionCount: 1,
  currentVersion: null,
  uploadedByUserId: userId,
  uploadedByName: 'Dewi Lestari',
  createdAt: now,
  updatedAt: now,
  libraryScope: 'personal' as const,
  libraryKind: 'files' as const,
  libraryOwnerUserId: userId,
  folderId: null,
});
const level = (over: Partial<FolderTreeLevel> = {}): FolderTreeLevel => ({
  folder: null,
  breadcrumbs: [],
  folders: [
    folder(folderA, 'Precedents', 2),
    folder(folderB, 'Research notes', 0),
  ],
  documents: {
    items: [
      libraryDocument(docA, 'Perjanjian Sewa.pdf'),
      libraryDocument(docB, 'Checklist.docx'),
    ],
    pageInfo: { nextCursor: null },
  },
  ...over,
});
const navigation = vi.hoisted(() => ({
  search: '',
  pathname: '/library/personal/files',
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
}));

function client(over: Partial<LibraryApi> = {}): LibraryApi {
  return {
    treeLevel: vi.fn(async () => level()),
    createFolder: vi.fn(async () =>
      folder('66666666-6666-4666-8666-666666666666', 'New folder'),
    ),
    renameFolder: vi.fn(),
    searchDocuments: vi.fn(async () => ({
      items: [],
      pageInfo: { nextCursor: null },
    })),
    moveDocuments: vi.fn(async () => ({ succeeded: [docA], refused: [] })),
    moveFolders: vi.fn(async () => ({ succeeded: [folderA], refused: [] })),
    copyDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    ...over,
  } as LibraryApi;
}
function mattersClient(): MattersApi {
  const page: ProjectPage = {
    items: [
      {
        version: 1,
        id: projectId,
        name: 'PT Sinar Abadi — wanprestasi',
        matterNumber: '045/LIT/2026',
        practiceArea: 'Litigation',
        owner: { userId, name: 'Dewi Lestari' },
        myRole: 'editor',
        memberCount: 3,
        chatCount: 4,
        lastActivityAt: now,
        createdAt: now,
      },
    ],
    pageInfo: { nextCursor: null },
  };
  return { list: vi.fn(async () => page) } as unknown as MattersApi;
}
function documentsClient(): DocumentsApi {
  return {
    folderTree: vi.fn(async () =>
      level({ folders: [folder(folderA, 'Evidence')] }),
    ),
    createFolder: vi.fn(),
    moveDocuments: vi.fn(),
  } as unknown as DocumentsApi;
}
async function show(
  api: LibraryApi,
  extra: Partial<Parameters<typeof LibraryPage>[0]> = {},
) {
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = await render(
    <QueryClientProvider client={query}>
      <LibraryPage
        client={api}
        tenantKey="tenant-1"
        libraryScope="personal"
        kind="files"
        organizationKind="team"
        organizationName="Kantor Hukum Nusantara"
        userName="Dewi Lestari"
        userId={userId}
        orgRole="owner"
        mattersClient={mattersClient()}
        documentsClient={documentsClient()}
        {...extra}
      />
    </QueryClientProvider>,
  );
  await settleUntil(
    () => view.container.querySelector('[data-slot="data-table"]') !== null,
  );
  return view;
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
const byText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === text,
  ) ?? null;
const dragEvent = (type: string, dataTransfer: object) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return event;
};

afterEach(() => {
  globalThis.document.body.innerHTML = '';
  navigation.search = '';
});

it('selects rows with checkboxes and resolves select-all-matching server-side within the 100-id cap', async () => {
  const capped = level({
    documents: {
      items: [libraryDocument(docA, 'Perjanjian Sewa.pdf')],
      pageInfo: { nextCursor: 'more' },
    },
  });
  const treeLevel = vi.fn(
    async (scope: unknown, kind: unknown, input?: unknown) => {
      void scope;
      void kind;
      void input;
      return capped;
    },
  );
  const api = client({ treeLevel });
  const view = await show(api);
  await click(
    view.container.querySelector(`[aria-label="Select Perjanjian Sewa.pdf"]`),
  );
  expect(
    view.container.querySelector('[role="toolbar"]')?.textContent,
  ).toContain('1 selected');
  await click(byText(view.container, 'Select all matching'));
  await settleUntil(() =>
    treeLevel.mock.calls.some(
      (call) => (call[2] as { limit?: number } | undefined)?.limit === 100,
    ),
  );
  expect(treeLevel).toHaveBeenCalledWith(
    'personal',
    'files',
    expect.objectContaining({ limit: 100 }),
  );
  expect(view.container.textContent).toContain('first 100 matching documents');
  expect(
    view.container.querySelector('[role="toolbar"]')?.textContent,
  ).toContain('1 selected');
  await view.unmount();
});

it('bulk-moves selected documents and folders from the Move-to dialog', async () => {
  const api = client();
  const view = await show(api);
  await click(
    view.container.querySelector(`[aria-label="Select Perjanjian Sewa.pdf"]`),
  );
  await click(
    view.container.querySelector(`[aria-label="Select folder Precedents"]`),
  );
  expect(
    view.container.querySelector('[role="toolbar"]')?.textContent,
  ).toContain('2 selected');
  await click(byText(view.container, 'Move to…'));
  await settleUntil(
    () =>
      globalThis.document.body.textContent?.includes('Move 2 items to…') ===
      true,
  );
  await click(
    globalThis.document.body.querySelector('[data-folder-picker-row="root"]'),
  );
  await click(
    [...globalThis.document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Move here',
    )!,
  );
  expect(api.moveDocuments).toHaveBeenCalledWith('personal', 'files', {
    ids: [docA],
    targetFolderId: null,
  });
  expect(api.moveFolders).toHaveBeenCalledWith('personal', 'files', {
    ids: [folderA],
    targetFolderId: null,
  });
  await view.unmount();
});

it('draggable document rows move onto folder rows through native HTML5 drag-and-drop', async () => {
  const api = client();
  const view = await show(api);
  const docRow = view.container.querySelector(
    `[data-library-row="document"][data-row-id="document-${docA}"]`,
  )!;
  const folderRow = view.container.querySelector(
    `[data-library-row="folder"][data-row-id="folder-${folderA}"]`,
  )!;
  const data = {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
    getData: vi.fn(() => `document:${docA}`),
    types: ['application/x-lexon-library-items'],
  };
  await act(async () => {
    docRow.dispatchEvent(dragEvent('dragstart', data));
    folderRow.dispatchEvent(dragEvent('dragover', data));
    folderRow.dispatchEvent(dragEvent('drop', data));
  });
  await settle();
  expect(data.setData).toHaveBeenCalled();
  expect(api.moveDocuments).toHaveBeenCalledWith('personal', 'files', {
    ids: [docA],
    targetFolderId: folderA,
  });
  await view.unmount();
});

it('copies selected library documents into a matter folder and reports per-item refusals', async () => {
  const copyDocuments = vi
    .fn()
    .mockResolvedValueOnce({
      succeeded: [],
      refused: [{ documentId: docA, reason: 'target_not_accessible' }],
    })
    .mockResolvedValueOnce({
      succeeded: [
        {
          documentId: docA,
          newDocumentId: docB,
          newDocumentVersionId: '44444444-4444-4444-8444-444444444449',
        },
      ],
      refused: [],
    });
  const api = client({ copyDocuments });
  const docs = documentsClient();
  const view = await show(api, { documentsClient: docs });
  await click(
    view.container.querySelector(`[aria-label="Select Perjanjian Sewa.pdf"]`),
  );
  await click(byText(view.container, 'Copy to matter'));
  await settleUntil(
    () =>
      globalThis.document.body.textContent?.includes(
        'Copy 1 document to a matter',
      ) === true,
  );
  await click(
    globalThis.document.body.querySelector(
      `[data-copy-matter-row="${projectId}"]`,
    ),
  );
  await settleUntil(
    () => globalThis.document.body.textContent?.includes('Evidence') === true,
  );
  await click(
    globalThis.document.body.querySelector(
      `[data-copy-folder-row="${folderA}"]`,
    ),
  );
  const dialog = globalThis.document.body.querySelector(
    '[data-slot="dialog-content"]',
  )!;
  await click(
    [...dialog.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Copy to matter',
    )!,
  );
  expect(copyDocuments).toHaveBeenCalledWith('personal', 'files', {
    documentIds: [docA],
    targetProjectId: projectId,
    targetFolderId: folderA,
  });
  await settleUntil(
    () =>
      globalThis.document.body.textContent?.includes(
        'target matter is not accessible',
      ) === true,
  );
  await click(
    [...globalThis.document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Retry refused',
    )!,
  );
  expect(copyDocuments).toHaveBeenLastCalledWith('personal', 'files', {
    documentIds: [docA],
    targetProjectId: projectId,
    targetFolderId: folderA,
  });
  await view.unmount();
});

it('surfaces per-item refusals after a drag-and-drop move', async () => {
  const api = client({
    moveDocuments: vi.fn(async () => ({
      succeeded: [],
      refused: [{ id: docA, reason: 'target_not_accessible' as const }],
    })),
  });
  const view = await show(api);
  const docRow = view.container.querySelector(
    `[data-library-row="document"][data-row-id="document-${docA}"]`,
  )!;
  const folderRow = view.container.querySelector(
    `[data-library-row="folder"][data-row-id="folder-${folderA}"]`,
  )!;
  const data = {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
    getData: vi.fn(),
    types: [],
  };
  await act(async () => {
    docRow.dispatchEvent(dragEvent('dragstart', data));
    folderRow.dispatchEvent(dragEvent('dragover', data));
    folderRow.dispatchEvent(dragEvent('drop', data));
  });
  await settleUntil(() =>
    view.container.textContent?.includes('target folder is not accessible'),
  );
  expect(view.container.textContent).toContain('Perjanjian Sewa.pdf');
  expect(view.container.textContent).toContain('0 moved · 1 refused');
  await view.unmount();
});
