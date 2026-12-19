import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    createUploadSession: vi.fn(),
    completeUploadFile: vi.fn(),
    cancelUploadSession: vi.fn(),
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
        userId={userId}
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
  it('uploads a personal-library file through a session and refreshes the collection', async () => {
    const sessionId = '77777777-7777-4777-8777-777777777777';
    const treeLevel = vi.fn(async () => level());
    const createUploadSessionImpl: LibraryApi['createUploadSession'] = async (
      _scope,
      _kind,
      input,
    ) => ({
      id: sessionId,
      projectId: null,
      folderId: null,
      libraryScope: 'personal' as const,
      libraryKind: 'files' as const,
      libraryOwnerUserId: userId,
      state: 'open' as const,
      files: input.files.map((file) => ({
        id: file.fileId,
        name: file.name,
        mediaType: file.mediaType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        state: 'pending' as const,
        refusalReason: null,
        targetDocumentId: null,
        documentId: null,
        documentVersionId: null,
        uploadUrl: `http://objects.test/${file.fileId}`,
      })),
      expiresAt: '2026-12-08T11:00:00.000Z',
      createdAt: now,
      updatedAt: now,
    });
    const createUploadSession = vi.fn(createUploadSessionImpl);
    const completeUploadFileImpl: LibraryApi['completeUploadFile'] = async (
      _scope,
      _kind,
      _session,
      id,
    ) => ({
      id,
      name: 'Perjanjian Sewa.pdf',
      mediaType: 'application/pdf' as const,
      sizeBytes: 1024,
      sha256: 'ab'.repeat(32),
      state: 'completed' as const,
      refusalReason: null,
      targetDocumentId: null,
      documentId: docA,
      documentVersionId: '44444444-4444-4444-8444-444444444447',
    });
    const completeUploadFile = vi.fn(completeUploadFileImpl);
    const api = client({ treeLevel, createUploadSession, completeUploadFile });
    const view = await show(api, {
      uploadTransport: async () => undefined,
    });
    try {
      const button = byText(view.container, 'Upload');
      expect(button).toBeTruthy();
      const input = view.container.querySelector<HTMLInputElement>(
        '[data-library-upload-input]',
      )!;
      const file = new File(['%PDF'], 'Perjanjian Sewa.pdf', {
        type: 'application/pdf',
      });
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [file],
      });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settleUntil(() =>
        Boolean(
          view.container
            .querySelector('[data-composer-upload-state]')
            ?.textContent?.includes('Processing'),
        ),
      );
      expect(createUploadSession).toHaveBeenCalledWith(
        'personal',
        'files',
        expect.objectContaining({
          files: [
            expect.objectContaining({
              name: 'Perjanjian Sewa.pdf',
              mediaType: 'application/pdf',
              sizeBytes: file.size,
              duplicateAction: 'keep_both',
            }),
          ],
        }),
      );
      expect(completeUploadFile).toHaveBeenCalledWith(
        'personal',
        'files',
        sessionId,
        expect.any(String),
      );
      await settleUntil(() => treeLevel.mock.calls.length > 1);
    } finally {
      await view.unmount();
    }
  });

  it('shows the firm-library upload control disabled for a member', async () => {
    const view = await show(client(), {
      libraryScope: 'firm',
      orgRole: 'member',
    });
    try {
      const upload = byText(view.container, 'Upload')?.closest('button');
      expect(upload).toBeTruthy();
      expect(upload?.disabled).toBe(true);
      expect(view.container.textContent).toContain(
        'Only owners and admins can upload to the firm library.',
      );
    } finally {
      await view.unmount();
    }
  });

  it('enables the firm-library upload control for an admin', async () => {
    const view = await show(client(), {
      libraryScope: 'firm',
      orgRole: 'admin',
    });
    try {
      const upload = [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Upload',
      );
      expect(upload).toBeTruthy();
      expect(upload?.disabled).toBe(false);
      expect(view.container.textContent).not.toContain(
        'Only owners and admins can upload to the firm library.',
      );
    } finally {
      await view.unmount();
    }
  });

  it('uses the current user name for their own row when the member-name join is absent', async () => {
    const own = document(docB, 'Own upload.pdf');
    delete (own as { uploadedByName?: string }).uploadedByName;
    const view = await show(
      client({
        treeLevel: vi.fn(async () =>
          level({
            documents: { items: [own], pageInfo: { nextCursor: null } },
            folders: [],
          }),
        ),
      }),
    );
    try {
      const row = view.container.querySelector(
        `[data-row-id="document-${docB}"]`,
      );
      expect(row?.textContent).toContain('Dewi Lestari');
      expect(row?.textContent).not.toContain('Former member');
    } finally {
      await view.unmount();
    }
  });

  it('keeps a valid file uploading when a sibling file is refused inline', async () => {
    const sessionId = '77777777-7777-4777-8777-777777777778';
    const createUploadSession = vi.fn(
      (async (_scope, _kind, input) =>
        ({
          id: sessionId,
          files: input.files.map((file) => ({
            id: file.fileId,
            uploadUrl: `http://objects.test/${file.fileId}`,
          })),
        }) as unknown as Awaited<
          ReturnType<LibraryApi['createUploadSession']>
        >) satisfies LibraryApi['createUploadSession'],
    );
    const completeUploadFile = vi.fn(
      (async () =>
        ({
          state: 'completed',
          refusalReason: null,
          documentId: docA,
          documentVersionId: '44444444-4444-4444-8444-444444444447',
        }) as unknown as Awaited<
          ReturnType<LibraryApi['completeUploadFile']>
        >) satisfies LibraryApi['completeUploadFile'],
    );
    const view = await show(
      client({ createUploadSession, completeUploadFile }),
      { uploadTransport: async () => undefined },
    );
    try {
      const input = view.container.querySelector<HTMLInputElement>(
        '[data-library-upload-input]',
      )!;
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [
          new File(['notes'], 'notes.txt', { type: 'text/plain' }),
          new File(['%PDF'], 'valid.pdf', { type: 'application/pdf' }),
        ],
      });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settleUntil(() => createUploadSession.mock.calls.length === 1);
      expect(view.container.textContent).toContain('notes.txt');
      expect(view.container.textContent).toContain(
        'Only PDF, DOCX, DOC, PNG, JPEG, and TIFF files are supported.',
      );
      expect(createUploadSession).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it('uploads files dropped onto the library collection', async () => {
    const sessionId = '77777777-7777-4777-8777-777777777779';
    const createUploadSession = vi.fn(
      (async (_scope, _kind, input) =>
        ({
          id: sessionId,
          files: input.files.map((file) => ({
            id: file.fileId,
            uploadUrl: `http://objects.test/${file.fileId}`,
          })),
        }) as unknown as Awaited<
          ReturnType<LibraryApi['createUploadSession']>
        >) satisfies LibraryApi['createUploadSession'],
    );
    const view = await show(client({ createUploadSession }), {
      uploadTransport: async () => undefined,
    });
    try {
      const input = view.container.querySelector<HTMLInputElement>(
        '[data-library-upload-input]',
      )!;
      const section = input.closest('section')!;
      const file = new File(['%PDF'], 'dropped.pdf', {
        type: 'application/pdf',
      });
      await act(async () => {
        const event = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', {
          value: { types: ['Files'], files: [file], dropEffect: '' },
        });
        section.dispatchEvent(event);
      });
      await settleUntil(() => createUploadSession.mock.calls.length === 1);
      expect(createUploadSession).toHaveBeenCalledWith(
        'personal',
        'files',
        expect.objectContaining({
          files: [expect.objectContaining({ name: 'dropped.pdf' })],
        }),
      );
    } finally {
      await view.unmount();
    }
  });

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

  it('singularizes the drag badge for one dragged item', async () => {
    const view = await show(client());
    const row = view.container.querySelector(
      `[data-row-id="document-${docA}"]`,
    );
    expect(row).not.toBeNull();
    await act(async () => {
      const event = new Event('dragstart', { bubbles: true });
      Object.defineProperty(event, 'dataTransfer', {
        value: { effectAllowed: '', setData: () => undefined },
      });
      row!.dispatchEvent(event);
    });
    await settle();
    expect(view.container.textContent).toContain('1 item — release to move');
    expect(view.container.textContent).not.toContain('1 items');
    await view.unmount();
  });

  it('the inline editor refusal text is allowed to wrap instead of clipping', async () => {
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
    await click(byText(view.container, 'New folder'));
    const input = view.container.querySelector(
      'input[aria-label="Folder name"]',
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, 'Exhibits');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    await settleUntil(
      () => view.container.querySelector('[role="alert"]') !== null,
    );
    const alert = view.container.querySelector('[role="alert"]')!;
    // The refusal sentence is longer than the row on both form factors; the
    // row's truncate/nowrap context (table cell, mobile title wrapper) must
    // never clip it mid-word — the message wraps to as many lines as it needs.
    expect(alert.className).toContain('whitespace-normal');
    await view.unmount();
  });

  describe('mobile rows', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });
    // Same jsdom width stub as test/data-views/mobile-rows.spec.tsx: the
    // data table flips to its mobile list under 640px container width.
    const narrow = () => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private cb: ResizeObserverCallback) {}
          observe(target: Element) {
            this.cb(
              [{ target, contentRect: { width: 356 } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            );
          }
          unobserve() {}
          disconnect() {}
        },
      );
    };
    const mobileRows = (root: HTMLElement) => [
      ...root.querySelectorAll('[data-slot="data-mobile-row"]'),
    ];

    it('renders folder and document rows with exactly one tile icon and one count line', async () => {
      narrow();
      const view = await show(client());
      const rows = mobileRows(view.container);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      const precedents = rows.find((row) =>
        row.textContent?.includes('Precedents'),
      );
      expect(precedents).toBeDefined();
      // r21 mobile composition: one lead tile, the name, the count line.
      // The defect pair (tile inside the reused desktop cell plus the lead
      // tile, count in the cell plus the count in meta) must not reappear.
      expect(precedents!.querySelectorAll('.rounded-full')).toHaveLength(1);
      expect(
        precedents!.textContent?.match(/2 direct documents/g),
      ).toHaveLength(1);
      const research = rows.find((row) =>
        row.textContent?.includes('Research notes'),
      );
      expect(research).toBeDefined();
      expect(research!.querySelectorAll('.rounded-full')).toHaveLength(1);
      expect(research!.textContent).toContain('No documents yet');
      expect(research!.textContent).not.toContain('0 direct documents');
      const document = rows.find((row) =>
        row.textContent?.includes('Perjanjian Sewa.pdf'),
      );
      expect(document).toBeDefined();
      expect(document!.querySelectorAll('.rounded-full')).toHaveLength(1);
      await view.unmount();
    });

    it('renders the inline folder editor with exactly one tile icon', async () => {
      narrow();
      const empty = level({
        folders: [],
        documents: { items: [], pageInfo: { nextCursor: null } },
      });
      const view = await show(client({ treeLevel: vi.fn(async () => empty) }));
      await click(byText(view.container, 'New folder'));
      const rows = mobileRows(view.container);
      expect(rows).toHaveLength(1);
      expect(
        rows[0]!.querySelector('input[aria-label="Folder name"]'),
      ).not.toBeNull();
      expect(rows[0]!.querySelectorAll('.rounded-full')).toHaveLength(1);
      await view.unmount();
    });
  });
});
