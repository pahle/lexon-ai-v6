import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FolderTreeLevel, ProjectPage } from '@lexon/contracts';
import { DocumentsDeleteDialog } from '../src/components/folders/delete-dialogs';
import { LibraryPage } from '../src/components/library/library-page';
import { LibraryClientError, type LibraryApi } from '../src/lib/library-api';
import type { DocumentsApi } from '../src/lib/documents-api';
import type { MattersApi } from '../src/lib/matters-api';
import { render, settle, settleUntil } from './render';

const userId = '55555555-5555-4555-8555-555555555555';
const folderA = '33333333-3333-4333-8333-333333333333';
const docA = '44444444-4444-4444-8444-444444444444';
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
  versionCount: 2,
  currentVersion: null,
  uploadedByUserId: userId,
  uploadedByName: 'Dewi Lestari',
  createdAt: now,
  updatedAt: now,
  libraryScope: 'personal' as const,
  libraryKind: 'templates' as const,
  libraryOwnerUserId: userId,
  folderId: null,
});
const level = (over: Partial<FolderTreeLevel> = {}): FolderTreeLevel => ({
  folder: null,
  breadcrumbs: [],
  folders: [folder(folderA, 'Precedents', 2)],
  documents: {
    items: [libraryDocument(docA, 'Template Perjanjian Sewa.docx')],
    pageInfo: { nextCursor: null },
  },
  ...over,
});
const navigation = vi.hoisted(() => ({
  search: '',
  pathname: '/library/personal/templates',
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
    createFolder: vi.fn(),
    renameFolder: vi.fn(),
    searchDocuments: vi.fn(async () => ({
      items: [],
      pageInfo: { nextCursor: null },
    })),
    moveDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    moveFolders: vi.fn(async () => ({ succeeded: [], refused: [] })),
    copyDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    folderDeleteCounts: vi.fn(async () => ({
      folderCount: 3,
      documentCount: 17,
    })),
    deleteFolder: vi.fn(async () => undefined),
    deleteDocuments: vi.fn(async () => ({ succeeded: [docA], refused: [] })),
    createUploadSession: vi.fn(),
    completeUploadFile: vi.fn(),
    cancelUploadSession: vi.fn(),
    presets: vi.fn(async () => ({ items: [preset] })),
    importPreset: vi.fn(async () => ({
      documentId: docA,
      documentVersionId: '44444444-4444-4444-8444-444444444447',
    })),
    ...over,
  };
}
const preset = {
  id: 'nda',
  title: 'Perjanjian Kerahasiaan Template',
  fileName: 'nda-template.docx',
  mediaType:
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const,
  sizeBytes: 1047,
  sha256: 'ab'.repeat(32),
};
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
      level({
        folders: [],
        documents: { items: [], pageInfo: { nextCursor: null } },
      }),
    ),
    createFolder: vi.fn(),
    moveDocuments: vi.fn(),
  } as unknown as DocumentsApi;
}
async function show(
  api: LibraryApi,
  kind: 'files' | 'templates' = 'templates',
) {
  navigation.pathname = `/library/personal/${kind}`;
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = await render(
    <QueryClientProvider client={query}>
      <LibraryPage
        client={api}
        tenantKey="tenant-1"
        libraryScope="personal"
        kind={kind}
        organizationKind="team"
        organizationName="Kantor Hukum Nusantara"
        userName="Dewi Lestari"
        userId={userId}
        orgRole="owner"
        mattersClient={mattersClient()}
        documentsClient={documentsClient()}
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
const buttonText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].findLast(
    (el) => el.textContent?.trim() === text,
  ) ?? null;
const clickMenuItem = async (text: string) => {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === text,
  );
  if (!item) throw new Error(`missing menu item ${text}`);
  await click(item);
};
afterEach(() => {
  document.body.innerHTML = '';
  navigation.search = '';
  navigation.replace.mockClear();
});

it('folder delete fetches exact counts at dialog open and confirms the same counts', async () => {
  const api = client();
  const view = await show(api, 'files');
  await click(
    view.container.querySelector('button[aria-label="Actions for Precedents"]'),
  );
  await clickMenuItem('Delete folder');
  await settleUntil(
    () =>
      document.body.textContent?.includes('3 folders, 17 documents') === true,
  );
  expect(api.folderDeleteCounts).toHaveBeenCalledWith(
    'personal',
    'files',
    folderA,
    expect.anything(),
  );
  await click(buttonText(document.body, 'Delete permanently'));
  expect(api.deleteFolder).toHaveBeenCalledWith(
    'personal',
    'files',
    folderA,
    {
      folderCount: 3,
      documentCount: 17,
    },
    expect.anything(),
  );
  await view.unmount();
});

it('a 409 count mismatch keeps the dialog open, surfaces staleness, and refreshes counts', async () => {
  const folderDeleteCounts = vi
    .fn()
    .mockResolvedValueOnce({ folderCount: 3, documentCount: 17 })
    .mockResolvedValueOnce({ folderCount: 4, documentCount: 19 });
  const deleteFolder = vi.fn(async () => {
    throw new LibraryClientError('CONFLICT', 409);
  });
  const api = client({ folderDeleteCounts, deleteFolder });
  const view = await show(api, 'files');
  await click(
    view.container.querySelector('button[aria-label="Actions for Precedents"]'),
  );
  await clickMenuItem('Delete folder');
  await settleUntil(
    () =>
      document.body.textContent?.includes('3 folders, 17 documents') === true,
  );
  await click(buttonText(document.body, 'Delete permanently'));
  await settleUntil(
    () => document.body.textContent?.includes('counts changed') === true,
  );
  expect(document.body.textContent).toContain('4 folders, 19 documents');
  expect(document.body.textContent).toContain('Review the refreshed impact');
  await view.unmount();
});

it('document delete confirms the exact selected count and keeps per-item stale refusals visible', async () => {
  const deleteDocuments = vi.fn(async () => ({
    succeeded: [],
    refused: [{ id: docA, reason: 'not_found' as const }],
  }));
  const api = client({ deleteDocuments });
  const view = await show(api);
  await click(
    view.container.querySelector(
      'button[aria-label="Actions for Template Perjanjian Sewa.docx"]',
    ),
  );
  await clickMenuItem('Delete document');
  await settleUntil(
    () => document.body.textContent?.includes('Delete this document?') === true,
  );
  expect(document.body.textContent).toContain('1 document');
  await click(buttonText(document.body, 'Delete document'));
  expect(deleteDocuments).toHaveBeenCalledWith(
    'personal',
    'templates',
    { ids: [docA] },
    expect.anything(),
  );
  await settleUntil(
    () => document.body.textContent?.includes('no longer available') === true,
  );
  expect(document.body.textContent).toContain('0 deleted · 1 refused');
  await view.unmount();
});

it('document delete explains a legal-hold refusal honestly', async () => {
  const deleteDocuments = vi.fn(async () => ({
    succeeded: [],
    refused: [{ id: docA, reason: 'legal_hold' as const }],
  }));
  const api = client({ deleteDocuments });
  const view = await show(api);
  await click(
    view.container.querySelector(
      'button[aria-label="Actions for Template Perjanjian Sewa.docx"]',
    ),
  );
  await clickMenuItem('Delete document');
  await click(buttonText(document.body, 'Delete document'));
  await settleUntil(
    () =>
      document.body.textContent?.includes('Legal hold prevents deletion') ===
      true,
  );
  expect(document.body.textContent).toContain(
    '“Template Perjanjian Sewa.docx” is on legal hold.',
  );
  expect(document.body.textContent).toContain(
    'A matter owner or organization owner/admin can lift the hold before deletion.',
  );
  expect(buttonText(document.body, 'Close')).toBeDefined();
  expect(buttonText(document.body, 'View hold')).toBeDefined();
  expect(document.body.textContent).not.toContain('Retry refused');
  expect(document.body.textContent).not.toContain('0 deleted · 1 refused');
  await view.unmount();
});

it('legal-hold view action shows the recorded hold basis without deleting again', async () => {
  const deleteDocuments = vi.fn(async () => ({
    succeeded: [],
    refused: [{ id: docA, reason: 'legal_hold' as const }],
  }));
  const view = await render(
    <DocumentsDeleteDialog
      open
      onOpenChange={() => undefined}
      documents={[
        {
          id: docA,
          name: 'Template Perjanjian Sewa.docx',
          legalHold: {
            basisNote: 'Court preservation request',
            setAt: now,
            inheritedFromMatter: false,
          },
        },
      ]}
      deleteDocuments={deleteDocuments}
    />,
  );
  await click(buttonText(document.body, 'Delete document'));
  await settleUntil(
    () => document.body.textContent?.includes('View hold') === true,
  );
  await click(buttonText(document.body, 'View hold'));
  await settleUntil(
    () => document.body.textContent?.includes('Basis note') === true,
  );
  expect(document.body.textContent).toContain('Court preservation request');
  expect(document.body.textContent).toContain(
    'cannot be deleted manually or by retention while this hold is active',
  );
  expect(deleteDocuments).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('preset catalog browses presets, previews metadata, imports to personal templates, and copies into a matter', async () => {
  const api = client();
  const view = await show(api);
  await click(buttonText(view.container, 'Preset catalog'));
  await settleUntil(
    () =>
      view.container.textContent?.includes(
        'Perjanjian Kerahasiaan Template',
      ) === true,
  );
  expect(api.presets).toHaveBeenCalled();
  await click(buttonText(view.container, 'Preview'));
  await settleUntil(
    () => document.body.textContent?.includes('sha256') === true,
  );
  expect(document.body.textContent).toContain('nda-template.docx');
  await click(buttonText(document.body, 'Close'));
  await click(buttonText(view.container, 'Import'));
  await settleUntil(
    () => document.body.textContent?.includes('Import preset') === true,
  );
  await click(buttonText(document.body, 'Import to personal Templates'));
  expect(api.importPreset).toHaveBeenCalledWith(
    'nda',
    {
      targetLibraryScope: 'personal',
      targetLibraryKind: 'templates',
    },
    expect.anything(),
  );
  await click(buttonText(view.container, 'Copy to matter'));
  await settleUntil(
    () =>
      document.body.textContent?.includes('Copy preset to a matter') === true,
  );
  await click(
    document.body.querySelector(`[data-copy-matter-row="${projectId}"]`),
  );
  await click(buttonText(document.body, 'Copy to matter'));
  expect(api.importPreset).toHaveBeenCalledWith(
    'nda',
    { targetProjectId: projectId },
    expect.anything(),
  );
  await view.unmount();
});
