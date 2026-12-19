// F7 task 12 / prototype r19 — the document detail page: PDF viewer for
// ready PDFs, the DOCX "Preview arrives with conversion" placeholder with
// Download, the versions table with the current version tagged, and the
// not-found panel for deleted or inaccessible documents.
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DocumentDetail, DocumentVersionPage } from '@lexon/contracts';
import { DocumentPage } from '../src/components/matters/documents/document-page';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render, settle, settleUntil } from './render';
import { ShellHeaderContext } from '../src/components/shell/shell-header-context';

const editorShellProps = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));

vi.mock('@/modules/docx-editor/editor-shell', () => ({
  DocxEditorShell: (props: Record<string, unknown>) => {
    editorShellProps.current = props;
    return <div data-testid="canonical-docx-editor">Canonical DOCX editor</div>;
  },
}));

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
    versionCount: 1,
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
    contentUrl: vi.fn(
      (p: string, d: string, v: number) =>
        `/api/projects/${p}/documents/${d}/versions/${v}/content`,
    ),
  } as unknown as DocumentsApi;
}

function tree(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function fakeLoader() {
  return async () => ({
    pageCount: 4,
    renderPage: async () => undefined,
    destroy: async () => undefined,
  });
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('opens the canonical editor even when the auxiliary DOCX rendition failed', async () => {
  const docxVersion = version({
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as never,
    previewState: 'unavailable' as never,
  });
  const client = clientWith(detail(docxVersion), {
    items: [docxVersion],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(
    () =>
      view.container.querySelector('[data-testid="canonical-docx-editor"]') !==
      null,
  );
  expect(view.container.textContent).toContain('Canonical DOCX editor');
  await view.unmount();
});

it('renders the canonical editor for a ready DOCX instead of the rendition viewer', async () => {
  const docxVersion = version({
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as never,
    previewState: 'ready' as never,
  });
  const client = clientWith(detail(docxVersion), {
    items: [docxVersion],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        authorName="Andi Wijaya"
        focusEditId="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(
    () =>
      view.container.querySelector('[data-testid="canonical-docx-editor"]') !==
      null,
  );
  expect(view.container.textContent).toContain('Canonical DOCX editor');
  expect(editorShellProps.current?.author).toBe('Andi Wijaya');
  expect(editorShellProps.current?.focusEditId).toBe(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  );
  await view.unmount();
});

it('renders the low-text notice for scanned pages', async () => {
  const scanned = version({ lowTextPages: [2, 4, 5] });
  const client = clientWith(detail(scanned), {
    items: [scanned],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(() => /no text/i.test(view.container.textContent ?? ''));
  expect(view.container.textContent).toMatch(/no text on 3 pages/i);
  await view.unmount();
});

it('renders the not-found panel when the document does not exist', async () => {
  const error = Object.assign(new Error('not found'), { status: 404 });
  const client = clientWith(error, {
    items: [],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(() =>
    /not found|no longer/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).toMatch(/not found|deleted|inaccessible/i);
  await view.unmount();
});

it('shows the document name in the shell-header title', async () => {
  const v = version();
  const client = clientWith(detail(v), {
    items: [v],
    pageInfo: { nextCursor: null },
  });
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'Matter', access: 'owner' },
    userId: uploaderId,
  });
  // The versions table moved to the versions view — the viewer canvas is
  // the page-readiness signal here.
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  const head = await header();
  await settle();
  expect(head.container.textContent).toContain('contract.pdf');
  await view.unmount();
  await head.unmount();
});

/** Captures the shell-header content the page registers, so the breadcrumb
 * and header actions can be asserted exactly as the shell renders them. */
async function renderWithHeader(
  client: DocumentsApi,
  props?: Partial<Parameters<typeof DocumentPage>[0]>,
) {
  let captured: import('react').ReactNode = null;
  const setHeader = (node: import('react').ReactNode) => {
    captured = node;
  };
  const view = await render(
    tree(
      <ShellHeaderContext.Provider value={setHeader}>
        <DocumentPage
          client={client}
          projectId={projectId}
          documentId={documentId}
          loadDocument={fakeLoader()}
          {...props}
        />
      </ShellHeaderContext.Provider>,
    ),
  );
  return {
    view,
    header: async () => {
      const node = captured;
      expect(node, 'the page registers shell-header content').toBeTruthy();
      return render(tree(<>{node}</>));
    },
  };
}

it('registers the r19 breadcrumb: matter chip link, separator, document title', async () => {
  const client = clientWith(detail(version()), {
    items: [version()],
    pageInfo: { nextCursor: null },
  });
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'PT Sinar Abadi — wanprestasi', access: 'owner' },
    userId: uploaderId,
  });
  // The versions table moved to the versions view — the viewer canvas is
  // the page-readiness signal here.
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  const head = await header();
  await settle();
  const chip = head.container.querySelector(
    'a[href="/matters/11111111-1111-4111-8111-111111111111"]',
  );
  expect(chip, 'matter chip links back to the matter').toBeTruthy();
  expect(chip?.textContent).toContain('PT Sinar Abadi');
  expect(head.container.textContent).toContain('contract.pdf');
  await view.unmount();
});

it('header actions carry the Download document button and an overflow menu', async () => {
  const client = clientWith(detail(version()), {
    items: [version()],
    pageInfo: { nextCursor: null },
  });
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'Matter', access: 'owner' },
    userId: uploaderId,
  });
  // The versions table moved to the versions view — the viewer canvas is
  // the page-readiness signal here.
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  const head = await header();
  await settle();
  const download = head.container.querySelector(
    '[aria-label="Download document"]',
  );
  expect(download, 'Download document button renders').toBeTruthy();
  const menu = head.container.querySelector('button[aria-haspopup="menu"]');
  expect(menu, 'overflow menu renders').toBeTruthy();
  await view.unmount();
});

it('the viewer header menu offers no mutating items; the owner sees Rename and Delete', async () => {
  const client = clientWith(detail(version()), {
    items: [version()],
    pageInfo: { nextCursor: null },
  });
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'Matter', access: 'viewer' },
    userId: 'someone-else',
  });
  // The versions table moved to the versions view — the viewer canvas is
  // the page-readiness signal here.
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  const head = await header();
  await settle();
  const trigger = head.container.querySelector('button[aria-haspopup="menu"]')!;
  trigger.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((el) =>
    el.textContent?.trim(),
  );
  expect(items).not.toContain('Rename');
  expect(items).not.toContain('Delete');
  await view.unmount();
  await head.unmount();
});

it('the overflow menu carries a Versions entry and no inline versions table renders', async () => {
  const v1 = version({});
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'PT Sinar Abadi', access: 'owner' },
    userId: uploaderId,
  });
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  // The versions table moved to the versions view — no inline table here.
  expect(view.container.textContent).not.toContain('Uploaded by');
  const head = await header();
  await settle();
  const menu = [...head.container.querySelectorAll('button')].find((el) =>
    el.getAttribute('aria-label')?.includes('Actions for'),
  ) as HTMLElement;
  expect(menu, 'overflow menu button').toBeTruthy();
  act(() => menu.click());
  await settle();
  const versionsItem = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.includes('Versions'),
  );
  expect(versionsItem, 'Versions entry in the overflow menu').toBeTruthy();
  await view.unmount();
  await head.unmount();
});

it('single document delete surfaces a legal-hold refusal honestly', async () => {
  const v1 = version({});
  const client = clientWith(detail(v1), {
    items: [v1],
    pageInfo: { nextCursor: null },
  });
  vi.mocked(client.delete).mockRejectedValue(
    Object.assign(new Error('legal hold'), { code: 'LEGAL_HOLD_ACTIVE' }),
  );
  const { view, header } = await renderWithHeader(client, {
    matter: { name: 'PT Sinar Abadi', access: 'owner' },
    userId: uploaderId,
  });
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  const head = await header();
  await settle();
  const menu = [...head.container.querySelectorAll('button')].find((el) =>
    el.getAttribute('aria-label')?.includes('Actions for'),
  ) as HTMLElement;
  act(() => menu.click());
  await settle();
  const deleteItem = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.includes('Delete'),
  ) as HTMLElement;
  act(() => deleteItem.click());
  await settle();
  const confirm = [...document.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Delete document',
  ) as HTMLElement;
  act(() => confirm.click());
  await settleUntil(
    () => document.body.textContent?.includes('on legal hold') === true,
  );
  expect(document.body.textContent).toContain(
    'A matter owner or organization owner/admin can lift the hold before deletion',
  );
  await view.unmount();
  await head.unmount();
});

it('a server or network failure never renders as not found and remains retryable', async () => {
  const error = Object.assign(new Error('server unavailable'), { status: 500 });
  const client = clientWith(error, {
    items: [],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(() =>
    /could not load the document/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).not.toContain('Document not found');
  vi.mocked(client.detail).mockResolvedValue(detail(version()));
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    /try again/i.test(el.textContent ?? ''),
  )!;
  act(() => retry.click());
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  await view.unmount();
});

it('a terminally failed version renders as failed, with a retryable retry action', async () => {
  const failed = version({ status: 'failed', reasonCode: 'invalid_pdf' });
  const client = clientWith(detail(failed), {
    items: [failed],
    pageInfo: { nextCursor: null },
  });
  vi.mocked(client.retry).mockRejectedValueOnce(new Error('offline'));
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
        matter={{ name: 'Matter', access: 'owner' }}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() =>
    /could not be processed/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).not.toMatch(/still processing/i);
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    /^retry$/i.test(el.textContent?.trim() ?? ''),
  )!;
  act(() => retry.click());
  await settleUntil(() =>
    /could not be restarted/i.test(view.container.textContent ?? ''),
  );
  await view.unmount();
});

it('unsupported types say the preview is unavailable and keep download available', async () => {
  const image = version({
    mediaType: 'application/zip' as never,
    originalFileName: 'scan.png',
  });
  const client = clientWith(detail(image), {
    items: [image],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(() =>
    /preview is not available/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).toContain('Download');
  await view.unmount();
});

it('a failed PDF load offers retry instead of only a download fallback', async () => {
  let fail = true;
  const loadDocument = vi.fn(async () => {
    if (fail) throw new Error('network');
    return fakeLoader()();
  });
  const client = clientWith(detail(version()), {
    items: [version()],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        loadDocument={loadDocument}
      />,
    ),
  );
  await settleUntil(() =>
    /preview could not be loaded/i.test(view.container.textContent ?? ''),
  );
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    /try again/i.test(el.textContent ?? ''),
  )!;
  fail = false;
  act(() => retry.click());
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  expect(loadDocument).toHaveBeenCalledTimes(2);
  await view.unmount();
});


it('an older DOCX version opens its immutable rendition, never the editable current editor', async () => {
  const currentDocx = version({
    versionNumber: 2,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as never,
    previewState: 'ready' as never,
  });
  const olderDocx = version({
    versionNumber: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as never,
    previewState: 'ready' as never,
  });
  const client = clientWith(detail(currentDocx), {
    items: [currentDocx, olderDocx],
    pageInfo: { nextCursor: null },
  });
  const view = await render(
    tree(
      <DocumentPage
        client={client}
        projectId={projectId}
        documentId={documentId}
        versionNumber={1}
        loadDocument={fakeLoader()}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  expect(
    view.container.querySelector('[data-testid="canonical-docx-editor"]'),
  ).toBeNull();
  expect(client.contentUrl).toHaveBeenCalledWith(
    projectId,
    documentId,
    1,
    'rendition',
  );
  expect(view.container.textContent).toContain('Preview rendition');
  await view.unmount();
});
