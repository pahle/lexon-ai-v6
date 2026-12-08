import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FolderTreeLevel } from '@lexon/contracts';
import { LibraryClientError, type LibraryApi } from '../src/lib/library-api';
import { LibraryPage } from '../src/components/library/library-page';
import { render, settle, settleUntil } from './render';

const userId = '55555555-5555-4555-8555-555555555555';
const folderA = '33333333-3333-4333-8333-333333333333';
const folderB = '33333333-3333-4333-8333-333333333334';
const docA = '44444444-4444-4444-8444-444444444444';
const docB = '44444444-4444-4444-8444-444444444445';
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
const document = (id: string, name: string) => ({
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
  folderId: folderA,
});
const level = (over: Partial<FolderTreeLevel> = {}): FolderTreeLevel => ({
  folder: null,
  breadcrumbs: [],
  folders: [
    folder(folderA, 'Precedents', 2),
    folder(folderB, 'Research notes', 0),
  ],
  documents: {
    items: [document(docA, 'Perjanjian Sewa.pdf')],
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
    renameFolder: vi.fn(async (_s, _k, id, input) => ({
      ...folder(id, input.name),
    })),
    searchDocuments: vi.fn(async () => ({
      items: [],
      pageInfo: { nextCursor: null },
    })),
    moveDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    moveFolders: vi.fn(async () => ({ succeeded: [], refused: [] })),
    copyDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    folderDeleteCounts: vi.fn(async () => ({
      folderCount: 1,
      documentCount: 0,
    })),
    deleteFolder: vi.fn(async () => undefined),
    deleteDocuments: vi.fn(async () => ({ succeeded: [], refused: [] })),
    presets: vi.fn(async () => ({ items: [] })),
    importPreset: vi.fn(async () => ({
      documentId: docA,
      documentVersionId: '44444444-4444-4444-8444-444444444447',
    })),
    ...over,
  };
}
async function show(
  api: LibraryApi,
  props: Partial<Parameters<typeof LibraryPage>[0]> = {},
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
        orgRole="owner"
        {...props}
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
  await act(async () => (el as HTMLElement).click());
  await settle();
};
const byText = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll('button,td,a,span')].find(
    (el) => el.textContent?.trim() === text,
  ) ?? null;
const clickMenuItem = async (text: string) => {
  const item = [...window.document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === text,
  );
  if (!item) throw new Error(`missing menu item ${text}`);
  await act(async () =>
    item.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    ),
  );
  await settle();
};

describe('LibraryPage', () => {
  it('renders the personal files surface with scope control, tabs, breadcrumbs, folders, documents, and summary', async () => {
    const api = client();
    const view = await show(api);
    expect(api.treeLevel).toHaveBeenCalledWith(
      'personal',
      'files',
      expect.objectContaining({ sort: 'uploaded', limit: 20 }),
      expect.anything(),
    );
    expect(view.container.querySelector('h1')?.textContent).toBe('Library');
    expect(
      view.container.querySelector(
        '[data-library-scope] [aria-selected="true"]',
      )?.textContent,
    ).toContain('Personal');
    expect(
      view.container.querySelector('[role="tab"][aria-selected="true"]')
        ?.textContent,
    ).toContain('Files');
    expect(
      view.container.querySelector('nav[aria-label="Library breadcrumbs"]')
        ?.textContent,
    ).toContain('Files');
    expect(view.container.textContent).toContain('Precedents');
    expect(view.container.textContent).toContain('2 direct documents');
    expect(view.container.textContent).toContain('Perjanjian Sewa.pdf');
    expect(view.container.textContent).toContain('2 folders · 1 document');
    const folderRow = view.container.querySelector(
      '[data-library-row="folder"]',
    );
    expect(folderRow).not.toBeNull();
    expect(folderRow?.className).toContain('bg-muted/45');
    await view.unmount();
  });

  it('opens folder rows and renders deep-link breadcrumbs inside the folder', async () => {
    navigation.search = `folder=${folderA}`;
    const inside = level({
      folder: { ...folder(folderA, 'Precedents'), parentId: null },
      breadcrumbs: [{ id: folderA, name: 'Precedents' }],
      folders: [folder(folderB, 'Termination')],
      documents: {
        items: [document(docA, 'Termination precedent.docx')],
        pageInfo: { nextCursor: null },
      },
    });
    const api = client({ treeLevel: vi.fn(async () => inside) });
    const view = await show(api);
    expect(api.treeLevel).toHaveBeenCalledWith(
      'personal',
      'files',
      expect.objectContaining({ folderId: folderA }),
      expect.anything(),
    );
    expect(
      view.container.querySelector('nav[aria-label="Library breadcrumbs"]')
        ?.textContent,
    ).toContain('Precedents');
    navigation.search = '';
    navigation.replace.mockClear();
    await click(view.container.querySelector('[data-library-row="folder"] td'));
    expect(navigation.replace).toHaveBeenCalledWith(
      `/library/personal/files?folder=${folderB}`,
    );
    await view.unmount();
  });

  it('keyset-paginates documents while keeping the complete folder list stable', async () => {
    const first = level({
      documents: {
        items: [document(docA, 'First.pdf')],
        pageInfo: { nextCursor: 'cursor-1' },
      },
    });
    const second = level({
      documents: {
        items: [document(docB, 'Second.pdf')],
        pageInfo: { nextCursor: null },
      },
    });
    const treeLevel = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const view = await show(client({ treeLevel }));
    await click(byText(view.container, 'Load more documents'));
    expect(treeLevel).toHaveBeenLastCalledWith(
      'personal',
      'files',
      expect.objectContaining({ cursor: 'cursor-1' }),
      expect.anything(),
    );
    await settleUntil(
      () => view.container.textContent?.includes('Second.pdf') === true,
    );
    expect(
      view.container.querySelectorAll('[data-library-row="folder"]'),
    ).toHaveLength(2);
    expect(view.container.textContent).toContain('First.pdf');
    expect(view.container.textContent).toContain('Second.pdf');
    await view.unmount();
  });

  it('shows the missing-folder notice when the backend falls back to the root level', async () => {
    const api = client({
      treeLevel: vi.fn(async () => level({ notice: 'folder_not_found' })),
    });
    const view = await show(api);
    expect(view.container.textContent).toContain(
      'That folder is no longer available. Showing the collection root.',
    );
    expect(
      view.container.querySelector('nav[aria-label="Library breadcrumbs"]')
        ?.textContent,
    ).toContain('Files');
    await view.unmount();
  });

  it('renders the r21 empty folder state and creates inline with validation and backend refusal surfacing', async () => {
    const createFolder = vi.fn(async () => {
      throw new LibraryClientError('folder_depth_exceeded', 422);
    });
    const empty = level({
      folders: [],
      documents: { items: [], pageInfo: { nextCursor: null } },
    });
    const view = await show(
      client({ treeLevel: vi.fn(async () => empty), createFolder }),
    );
    expect(view.container.textContent).toContain('This folder is empty');
    await click(byText(view.container, 'New folder'));
    const input = view.container.querySelector(
      'input[aria-label="Folder name"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    input.focus();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, '   ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settle();
    expect(createFolder).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain('Enter a folder name.');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, 'Deep folder');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settleUntil(
      () =>
        view.container.textContent?.includes(
          'Folders can nest up to 10 levels',
        ) === true,
    );
    expect(createFolder).toHaveBeenCalledWith('personal', 'files', {
      name: 'Deep folder',
    });
    await view.unmount();
  });

  it('renames a folder inline from its row menu and cancels with Escape', async () => {
    const api = client();
    const view = await show(api);
    await act(async () =>
      view.container
        .querySelector('button[aria-label="Actions for Precedents"]')!
        .dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true }),
        ),
    );
    await settle();
    await clickMenuItem('Rename folder');
    const input = view.container.querySelector(
      'input[aria-label="Folder name"]',
    ) as HTMLInputElement;
    expect(input.value).toBe('Precedents');
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    );
    await settle();
    expect(
      view.container.querySelector('input[aria-label="Folder name"]'),
    ).toBeNull();
    await act(async () =>
      view.container
        .querySelector('button[aria-label="Actions for Precedents"]')!
        .dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true }),
        ),
    );
    await settle();
    await clickMenuItem('Rename folder');
    const editor = view.container.querySelector(
      'input[aria-label="Folder name"]',
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(editor, 'Renamed');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settle();
    expect(api.renameFolder).toHaveBeenCalledWith(
      'personal',
      'files',
      folderA,
      { name: 'Renamed' },
    );
    await view.unmount();
  });

  it('uses collection-wide keyset search with the closed type filter and flat-result breadcrumbs', async () => {
    navigation.search = 'query=sewa&type=word';
    const result = {
      ...document(docA, 'Perjanjian Sewa.docx'),
      libraryScope: undefined,
      libraryKind: undefined,
      libraryOwnerUserId: undefined,
    } as never;
    const searchDocuments = vi.fn(async () => ({
      items: [result],
      pageInfo: { nextCursor: null },
    }));
    const view = await show(client({ searchDocuments }));
    expect(searchDocuments).toHaveBeenCalledWith(
      'personal',
      'files',
      { query: 'sewa', type: 'word', cursor: undefined, limit: 20 },
      expect.anything(),
    );
    expect(
      view.container.querySelector('nav[aria-label="Library breadcrumbs"]')
        ?.textContent,
    ).toContain('Search results');
    expect(view.container.textContent).toContain(
      'Flat results across all folders.',
    );
    expect(
      view.container.querySelector('[data-library-row="folder"]'),
    ).toBeNull();
    navigation.search = '';
    await view.unmount();
  });

  it('supports arrow-key navigation across the personal and firm scope tabs', async () => {
    navigation.push.mockClear();
    const view = await show(client());
    const personal = view.container.querySelector(
      '[data-library-scope] [aria-selected="true"]',
    ) as HTMLElement;
    personal.focus();
    await act(async () =>
      personal.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      ),
    );
    expect(navigation.push).toHaveBeenCalledWith('/library/firm/files');
    expect(
      (window.document.activeElement as HTMLElement | null)?.textContent,
    ).toContain('Firm');
    await view.unmount();
  });

  it('hides folder mutation affordances from firm members without manage permission', async () => {
    const view = await show(client(), {
      libraryScope: 'firm',
      orgRole: 'member',
    });
    expect(byText(view.container, 'New folder')).toBeNull();
    expect(
      view.container.querySelector(
        'button[aria-label="Actions for Precedents"]',
      ),
    ).toBeNull();
    expect(view.container.textContent).toContain(
      'Shared with everyone at Kantor Hukum Nusantara',
    );
    await view.unmount();
  });
});
