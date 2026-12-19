// F7 task 12 / prototype r19 — the versions view: the versions table as
// the main content with the current version tagged and the count footer.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DocumentDetail, DocumentVersionPage } from '@lexon/contracts';
import { DocumentVersionsPage } from '../src/components/matters/documents/document-versions-page';
import type { DocumentsApi } from '../src/lib/documents-api';
import { act } from 'react';
import { render, settle, settleUntil } from './render';
import { ShellHeaderContext } from '../src/components/shell/shell-header-context';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const documentId = '22222222-2222-4222-8222-222222222222';
const uploaderId = '77777777-7777-4777-8777-777777777777';

function version(
  overrides: Partial<import('@lexon/contracts').DocumentVersionSummary> = {},
) {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    versionNumber: 1,
    mediaType: 'application/pdf' as const,
    sizeBytes: 2048,
    status: 'ready' as const,
    stage: null,
    reasonCode: null,
    pageCount: 4,
    lowTextPages: [],
    language: 'eng',
    processingAttempts: 1,
    ocrState: 'not_needed' as const,
    ocrPagesDone: null,
    ocrPagesTotal: null,
    ocrPageLimitTotal: null,
    ocrLowConfidencePages: [],
    ocrArtifactAvailable: false,
    previewState: 'not_needed' as const,
    createdAt: '2026-12-01T09:00:00.000Z',
    activatedAt: '2026-12-01T09:00:05.000Z',
    processedAt: '2026-12-01T09:00:05.000Z',
    uploadedByUserId: uploaderId,
    ...overrides,
  };
}

function detail(
  currentVersion: ReturnType<typeof version> | null,
): DocumentDetail {
  return {
    id: documentId,
    projectId,
    displayName: 'contract.pdf',
    versionCount: 2,
    currentVersion,
    uploadedByUserId: uploaderId,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:05.000Z',
  };
}

function clientWith(
  detailResult: DocumentDetail | Error,
  versions: DocumentVersionPage,
) {
  return {
    list: vi.fn(),
    detail: vi.fn(async () => {
      if (detailResult instanceof Error) throw detailResult;
      return detailResult;
    }),
    versions: vi.fn(async () => versions),
    rename: vi.fn(),
    retry: vi.fn(),
    delete: vi.fn(),
    createUploadSession: vi.fn(),
    getUploadSession: vi.fn(),
    completeUploadFile: vi.fn(),
    cancelUploadSession: vi.fn(),
    downloadUrl: vi.fn(
      (p: string, d: string, v: number) =>
        `/api/projects/${p}/documents/${d}/versions/${v}/download`,
    ),
    contentUrl: vi.fn(),
    restoreEditorVersion: vi.fn(async () => ({
      versionId: '99999999-9999-4999-8999-999999999999',
      sha256: 'ab'.repeat(32),
      sizeBytes: 128,
      createdAt: '2026-12-01T09:00:00.000Z',
    })),
    renameEditorVersion: vi.fn(async () => undefined),
    deleteEditorVersion: vi.fn(async () => undefined),
  } as unknown as DocumentsApi;
}

function tree(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ShellHeaderContext.Provider value={() => undefined}>
        {children}
      </ShellHeaderContext.Provider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('renders the versions table as the main content with the current version tagged', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  const v2 = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  });
  const client = clientWith(detail(v2), {
    items: [v2, v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  // v2 is the current version — the tag sits on its row, never on v1.
  expect(view.container.textContent).toContain('Current');
  const v2row = [...view.container.querySelectorAll('tr')].find((el) =>
    el.textContent?.includes('v2'),
  );
  expect(v2row?.textContent).toContain('Current');
  const v1row = [...view.container.querySelectorAll('tr')].find(
    (el) => el.textContent?.includes('v1') && !el.textContent?.includes('v2'),
  );
  expect(v1row?.textContent ?? '').not.toContain('Current');
  // The r19 count footer.
  expect(view.container.textContent).toContain('2 versions');
  await view.unmount();
});

it('deleted or inaccessible documents land on the not-found panel', async () => {
  const client = clientWith(
    Object.assign(new Error('not found'), { status: 404 }),
    {
      items: [],
      pageInfo: { nextCursor: null },
    },
  );
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Document not found'),
  );
  expect(view.container.textContent).toContain('Back to the matter');
  await view.unmount();
});

async function openVersionRowMenu(
  view: Awaited<ReturnType<typeof render>>,
  versionNumber: number,
) {
  const row = [...view.container.querySelectorAll('tr')].find((el) =>
    el.textContent?.includes(`v${versionNumber}`),
  );
  const trigger = row?.querySelector(
    `button[aria-label="Actions for version ${versionNumber}"]`,
  ) as HTMLElement | null;
  expect(trigger, `row menu for v${versionNumber}`).toBeTruthy();
  await act(async () => trigger!.click());
  await settle();
}

function menuItem(label: string) {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
    el.textContent?.includes(label),
  ) as HTMLElement | undefined;
  expect(item, `${label} menu item`).toBeTruthy();
  return item!;
}

function button(label: string) {
  const control = [...document.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === label,
  ) as HTMLElement | undefined;
  expect(control, `${label} button`).toBeTruthy();
  return control!;
}

it('restoring a prior version confirms first, calls the editor restore route, and refreshes the list', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    originalFileName: 'contract-v1.docx',
  });
  const v2 = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    originalFileName: 'contract-v2.docx',
  });
  const client = clientWith(detail(v2), {
    items: [v2, v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  await act(async () => menuItem('Restore').click());
  await settleUntil(
    () => document.body.textContent?.includes('Restore version 1?') === true,
  );
  expect(document.body.textContent).toContain(
    'Restore writes a new immutable child version',
  );
  await act(async () => button('Restore version').click());
  await settleUntil(
    () => vi.mocked(client.restoreEditorVersion).mock.calls.length === 1,
  );
  expect(client.restoreEditorVersion).toHaveBeenCalledWith(
    projectId,
    documentId,
    v1.id,
  );
  await settleUntil(() => vi.mocked(client.versions).mock.calls.length > 1);
  await view.unmount();
});

it('renaming a version sends only the bounded original file name and refreshes', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    originalFileName: 'contract-v1.docx',
  });
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  await act(async () => menuItem('Rename').click());
  await settleUntil(
    () => document.body.textContent?.includes('Rename version 1') === true,
  );
  const input = document.querySelector(
    '#version-rename-input',
  ) as HTMLInputElement | null;
  expect(input?.value).toBe('contract-v1.docx');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input!, 'contract-final.docx');
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Rename version').click());
  await settleUntil(
    () => vi.mocked(client.renameEditorVersion).mock.calls.length === 1,
  );
  expect(client.renameEditorVersion).toHaveBeenCalledWith(
    projectId,
    documentId,
    v1.id,
    { originalFileName: 'contract-final.docx' },
  );
  await settleUntil(() => vi.mocked(client.versions).mock.calls.length > 1);
  await view.unmount();
});

it('deleting a version confirms destructively, calls the editor delete route, and surfaces legal-hold refusal', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  const v2 = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  });
  const client = clientWith(detail(v2), {
    items: [v2, v1],
    pageInfo: { nextCursor: null },
  });
  vi.mocked(client.deleteEditorVersion).mockRejectedValue(
    Object.assign(new Error('legal hold'), { code: 'LEGAL_HOLD_ACTIVE' }),
  );
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  await act(async () => menuItem('Delete').click());
  await settleUntil(
    () => document.body.textContent?.includes('Delete version 1?') === true,
  );
  expect(document.body.textContent).toContain('cannot be undone');
  await act(async () => button('Delete version').click());
  await settleUntil(
    () => document.body.textContent?.includes('on legal hold') === true,
  );
  expect(client.deleteEditorVersion).toHaveBeenCalledWith(
    projectId,
    documentId,
    v1.id,
  );
  await view.unmount();
});

it('viewers cannot manage versions and the sole remaining version has no delete action', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'viewer' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  expect(menuItem('Download')).toBeTruthy();
  for (const label of ['Restore', 'Rename', 'Delete'])
    expect(
      [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
        el.textContent?.includes(label),
      ),
    ).toBeUndefined();
  await view.unmount();

  document.body.innerHTML = '';
  const ownerView = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (ownerView.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(ownerView, 1);
  expect(menuItem('Rename')).toBeTruthy();
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Delete'),
    ),
  ).toBeUndefined();
  expect(ownerView.container.textContent).toContain(
    'deletion never removes the last version',
  );
  await ownerView.unmount();
});

it('a versions-list failure renders a retryable load failure, never endless loading', async () => {
  const v1 = version({});
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  vi.mocked(client.versions).mockRejectedValueOnce(new Error('offline'));
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'Matter', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    /could not load the versions/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).not.toContain('Preparing the versions');
  vi.mocked(client.versions).mockResolvedValue({
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    /try again/i.test(el.textContent ?? ''),
  )!;
  await act(async () => retry.click());
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await view.unmount();
});

it('a ready prior version carries an Open action before any destructive action', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  const v2 = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  });
  const client = clientWith(detail(v2), {
    items: [v2, v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'Matter', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  expect(menuItem('Open')).toBeTruthy();
  await view.unmount();
});

it('version rows include time, use sentence capitalization, and clarify immutable original filenames', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    createdAt: '2026-12-01T09:24:00.000Z',
    originalFileName: 'contract-v1.pdf',
  });
  const v2 = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    createdAt: '2026-12-01T15:05:00.000Z',
  });
  const client = clientWith(detail(v2), {
    items: [v2, v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  const row = [...view.container.querySelectorAll('tr')].find((el) =>
    el.textContent?.includes('v1'),
  )!;
  expect(row.textContent).toMatch(/\d{1,2}:\d{2}/);
  expect(view.container.textContent).toContain('Current');
  expect(view.container.textContent).not.toContain('current');
  await openVersionRowMenu(view, 1);
  await act(async () => menuItem('Rename').click());
  await settleUntil(
    () => document.body.textContent?.includes('Rename version 1') === true,
  );
  expect(document.body.textContent).toContain(
    'This changes the original file name recorded for this version',
  );
  await view.unmount();
});

it('blank version names disable the rename submit action', async () => {
  const v1 = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    originalFileName: 'contract-v1.pdf',
  });
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentVersionsPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        matter={{ name: 'PT Sinar Abadi', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Uploaded by'),
  );
  await openVersionRowMenu(view, 1);
  await act(async () => menuItem('Rename').click());
  await settleUntil(
    () => document.body.textContent?.includes('Rename version 1') === true,
  );
  const input = document.body.querySelector<HTMLInputElement>(
    '#version-rename-input',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = button('Rename version') as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(client.renameEditorVersion).not.toHaveBeenCalled();
  await view.unmount();
});
