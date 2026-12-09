// F7.1 task 13 / prototype r20 — the enrichment-state UI: documents-list
// OCR/preview rows (running with page progress, waiting for capacity,
// low-confidence, over-limit partial, failed with editor retry, preview
// unavailable), the widened type labels, r20 upload + empty-state copy,
// the viewer source selection (ocr artifact / rendition / original), the
// viewer notices and panels, and the single-image chrome. Copy is
// verbatim from the r20 prototype — never paraphrased.
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  DocumentPage,
  DocumentSummary,
  DocumentVersionSummary,
} from '@lexon/contracts';
import { DocumentsCard } from '../src/components/matters/documents/documents-card';
import { DocumentPage as DocumentPageView } from '../src/components/matters/documents/document-page';
import {
  PdfViewer,
  type PdfDocumentHandle,
} from '../src/components/matters/documents/pdf-viewer';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render, settle, settleUntil } from './render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

// useIsMobile is module-mocked so the breakpoint-resolution window is
// controllable: undefined reproduces the pre-effect first render honestly.
const mockIsMobile = { current: 'real' as boolean | undefined | 'real' };
vi.mock('../src/hooks/use-mobile', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/hooks/use-mobile')>();
  return {
    ...mod,
    useIsMobile: () =>
      mockIsMobile.current === 'real'
        ? mod.useIsMobile()
        : mockIsMobile.current,
  };
});

const projectId = '11111111-1111-4111-8111-111111111111';
const docId = '22222222-2222-4222-8222-222222222222';
const uploaderId = '77777777-7777-4777-8777-777777777777';

function version(
  overrides: Partial<DocumentVersionSummary> = {},
): DocumentVersionSummary {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    versionNumber: 1,
    mediaType: 'application/pdf',
    sizeBytes: 2048,
    status: 'ready',
    stage: null,
    reasonCode: null,
    pageCount: 20,
    lowTextPages: [],
    language: 'eng',
    processingAttempts: 1,
    ocrState: 'not_needed',
    ocrPagesDone: null,
    ocrPagesTotal: null,
    ocrPageLimitTotal: null,
    ocrLowConfidencePages: [],
    ocrArtifactAvailable: false,
    previewState: 'not_needed',
    createdAt: '2026-12-01T09:00:00.000Z',
    activatedAt: '2026-12-01T09:00:05.000Z',
    processedAt: '2026-12-01T09:00:05.000Z',
    uploadedByUserId: uploaderId,
    ...overrides,
  };
}

function makeDocument(
  currentVersion: DocumentVersionSummary | null,
  overrides: Partial<DocumentSummary> = {},
): DocumentSummary {
  return {
    id: docId,
    projectId,
    displayName: 'scan.pdf',
    versionCount: 1,
    currentVersion,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:05.000Z',
    uploadedByUserId: uploaderId,
    ...overrides,
  };
}

function clientWith(page: DocumentPage, detailDoc?: DocumentSummary) {
  return {
    list: vi.fn(async () => ({
      notModified: false as const,
      page,
      etag: 'W/"test.1"',
    })),
    detail: vi.fn(async () => detailDoc ?? page.items[0]),
    versions: vi.fn(),
    rename: vi.fn(),
    retry: vi.fn(async () => undefined),
    retryOcr: vi.fn(async () => undefined),
    retryPreview: vi.fn(async () => undefined),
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
      (p: string, d: string, v: number, source?: string) =>
        `/api/projects/${p}/documents/${d}/versions/${v}/content${
          source === undefined ? '' : `?source=${source}`
        }`,
    ),
  } as unknown as DocumentsApi;
}

function tree(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function fakeHandle(pageCount: number): PdfDocumentHandle {
  return {
    pageCount,
    renderPage: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

// ---------- list rows ----------

async function renderCard(
  doc: DocumentSummary,
  access: 'owner' | 'editor' | 'viewer' = 'editor',
) {
  const client = clientWith({ items: [doc], pageInfo: { nextCursor: null } });
  const view = await render(
    tree(
      <DocumentsCard
        client={client}
        projectId={projectId}
        access={access}
        userId={uploaderId}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('scan.pdf'));
  return { view, client };
}

it('renders the widened type labels DOC/PNG/JPEG/TIFF in the list', async () => {
  for (const [mediaType, label] of [
    ['application/msword', 'DOC'],
    ['image/png', 'PNG'],
    ['image/jpeg', 'JPEG'],
    ['image/tiff', 'TIFF'],
  ] as const) {
    document.body.innerHTML = '';
    const { view } = await renderCard(makeDocument(version({ mediaType })));
    const cells = [...view.container.querySelectorAll('td')].map((td) =>
      td.textContent?.trim(),
    );
    expect(cells, `type label for ${mediaType}`).toContain(label);
  }
});

it('renders the OCR running row with page progress and the r20 marker', async () => {
  const { view } = await renderCard(
    makeDocument(
      version({
        ocrState: 'running',
        ocrPagesDone: 7,
        ocrPagesTotal: 20,
      }),
    ),
  );
  const row = view.container.querySelector('[data-ocr-running]');
  expect(row, 'running marker renders').toBeTruthy();
  expect(row!.textContent).toContain('Reading scanned pages');
  expect(row!.textContent).toContain('7 of 20 pages');
  expect(row!.textContent).not.toContain('Ready');
});

it('renders the waiting row with the queued page count, pluralized', async () => {
  const { view } = await renderCard(
    makeDocument(version({ ocrState: 'waiting_capacity', ocrPagesTotal: 3 })),
  );
  const row = view.container.querySelector('[data-ocr-waiting]');
  expect(row, 'waiting marker renders').toBeTruthy();
  expect(row!.textContent).toContain('Waiting for OCR capacity');
  expect(row!.textContent).toContain('3 pages queued');
});

it('renders the queued state as waiting with singular page copy', async () => {
  const { view } = await renderCard(
    makeDocument(version({ ocrState: 'queued', ocrPagesTotal: 1 })),
  );
  const row = view.container.querySelector('[data-ocr-waiting]');
  expect(row, 'queued renders as the waiting row').toBeTruthy();
  expect(row!.textContent).toContain('1 page queued');
});

it('renders the low-confidence row naming one page', async () => {
  const { view } = await renderCard(
    makeDocument(version({ ocrState: 'done', ocrLowConfidencePages: [1] })),
  );
  const row = view.container.querySelector('[data-ocr-lowconf]');
  expect(row, 'lowconf marker renders').toBeTruthy();
  expect(row!.textContent).toContain('Ready');
  expect(row!.textContent).toContain('Low confidence: page 1');
});

it('renders the low-confidence row naming several pages', async () => {
  const { view } = await renderCard(
    makeDocument(version({ ocrState: 'done', ocrLowConfidencePages: [4, 7] })),
  );
  const row = view.container.querySelector('[data-ocr-lowconf]');
  expect(row!.textContent).toContain('Low confidence: pages 4, 7');
});

it('renders the over-limit partial row with the read-of-total count', async () => {
  const { view } = await renderCard(
    makeDocument(
      version({
        ocrState: 'done_partial',
        ocrPagesDone: 500,
        ocrPagesTotal: 500,
        ocrPageLimitTotal: 140,
      }),
    ),
  );
  const row = view.container.querySelector('[data-ocr-partial]');
  expect(row, 'partial marker renders').toBeTruthy();
  expect(row!.textContent).toContain('500 of 640 pages read');
});

it('renders the OCR failed row with an editor retry action', async () => {
  const doc = makeDocument(version({ ocrState: 'failed' }));
  const { view, client } = await renderCard(doc, 'editor');
  const row = view.container.querySelector('[data-ocr-failed]');
  expect(row, 'failed marker renders').toBeTruthy();
  expect(row!.textContent).toContain('OCR failed');
  const retry = [...row!.querySelectorAll('button')].find((el) =>
    el.textContent?.includes('Retry OCR'),
  );
  expect(retry, 'editor sees the inline Retry OCR action').toBeTruthy();
  retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(vi.mocked(client.retryOcr).mock.calls.length).toBe(1);
  expect(vi.mocked(client.retryOcr).mock.calls[0]![2]).toBe(
    '33333333-3333-4333-8333-333333333333',
  );
});

it('renders the mobile OCR failed row with the editor retry action', async () => {
  // DataTable switches below 640px from its own ResizeObserver measurement.
  // jsdom has no layout engine, so the test supplies exactly that measured
  // width; the row markup and retry wiring are then the real product paths.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.#callback = callback;
      }
      observe(target: Element) {
        this.#callback(
          [
            {
              target,
              contentRect: { width: 390, height: 844 },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
  try {
    const doc = makeDocument(version({ ocrState: 'failed' }));
    const { view, client } = await renderCard(doc, 'editor');
    await settleUntil(
      () =>
        view.container.querySelector('[data-slot="data-mobile-row"]') !== null,
    );
    const row = view.container.querySelector(
      '[data-slot="data-mobile-row"] [data-ocr-failed]',
    );
    expect(row, 'mobile failed marker renders').toBeTruthy();
    const retry = [...row!.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('Retry OCR'),
    );
    expect(
      retry,
      'mobile editor sees the inline Retry OCR action',
    ).toBeTruthy();
    retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(vi.mocked(client.retryOcr).mock.calls.length).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('renders the OCR failed row without a retry action for viewers', async () => {
  const { view } = await renderCard(
    makeDocument(version({ ocrState: 'failed' })),
    'viewer',
  );
  const row = view.container.querySelector('[data-ocr-failed]');
  expect(row!.textContent).toContain('OCR failed');
  expect(
    row!.querySelector('button'),
    'no retry button for viewers',
  ).toBeNull();
});

it('renders the preview-unavailable row with the retry action for editors', async () => {
  const { view, client } = await renderCard(
    makeDocument(
      version({
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        previewState: 'unavailable',
      }),
    ),
  );
  const row = view.container.querySelector('[data-preview-unavailable]');
  expect(row, 'preview-unavailable marker renders').toBeTruthy();
  expect(row!.textContent).toContain('Preview unavailable');
  const retry = [...row!.querySelectorAll('button')].find((el) =>
    el.textContent?.includes('Retry preview'),
  );
  expect(retry, 'editor sees the Retry preview action').toBeTruthy();
  retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(vi.mocked(client.retryPreview).mock.calls.length).toBe(1);
});

it('wraps the enrichment sub copy onto its own line per the r20 .docst structure', async () => {
  // r20 `.docst` is inline-flex with flex-wrap and `.docsub` is flex-basis
  // 100%: the sub copy drops below the label, which is why the compact copy
  // reads fully inside the fixed 180px desktop status column. When the sub
  // rides the label's line instead, the column clips it — the reviewer
  // STOP (e) must-fix on matter-documents-ocr desktop. jsdom has no layout
  // engine, so this pins the structural contract; the captures prove pixels.
  const states: Array<[Partial<DocumentVersionSummary>, string]> = [
    [
      { ocrState: 'running', ocrPagesDone: 7, ocrPagesTotal: 20 },
      '[data-ocr-running]',
    ],
    [{ ocrState: 'waiting_capacity', ocrPagesTotal: 3 }, '[data-ocr-waiting]'],
    [{ ocrState: 'done', ocrLowConfidencePages: [1] }, '[data-ocr-lowconf]'],
    [
      {
        ocrState: 'done_partial',
        ocrPagesDone: 500,
        ocrPagesTotal: 500,
        ocrPageLimitTotal: 140,
      },
      '[data-ocr-partial]',
    ],
    [{ ocrState: 'failed' }, '[data-ocr-failed]'],
    [
      {
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        previewState: 'unavailable',
      },
      '[data-preview-unavailable]',
    ],
  ];
  for (const [overrides, marker] of states) {
    document.body.innerHTML = '';
    const { view } = await renderCard(makeDocument(version(overrides)));
    const row = view.container.querySelector(marker);
    expect(row, `${marker} renders`).toBeTruthy();
    expect(
      row!.className,
      `${marker} shell is a wrapping flex row (r20 .docst)`,
    ).toContain('flex-wrap');
    const spans = row!.querySelectorAll(':scope > span');
    const subline = spans[spans.length - 1];
    expect(
      subline?.className ?? '',
      `${marker} sub copy spans the full row width (r20 .docsub)`,
    ).toContain('basis-full');
  }
});

it('renders the r20 empty-state copy naming all accepted types', async () => {
  const client = clientWith({ items: [], pageInfo: { nextCursor: null } });
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('No documents yet'),
  );
  expect(view.container.textContent).toContain(
    'Upload PDF, DOCX, DOC, PNG, JPEG, or TIFF files — contracts, evidence, reference —',
  );
});

// ---------- viewer source selection ----------

async function renderDocumentPage(
  doc: DocumentSummary,
  access: 'owner' | 'editor' | 'viewer' = 'editor',
) {
  const client = clientWith(
    { items: [doc], pageInfo: { nextCursor: null } },
    doc,
  );
  const view = await render(
    tree(
      <DocumentPageView
        client={client}
        projectId={projectId}
        documentId={docId}
        matter={{ name: 'Matter', access }}
        userId={uploaderId}
        loadDocument={async () => fakeHandle(20)}
      />,
    ),
  );
  await settle();
  await settle();
  return { view, client };
}

it('views a PDF through the OCR artifact when one exists', async () => {
  const { client } = await renderDocumentPage(
    makeDocument(version({ ocrArtifactAvailable: true, ocrState: 'done' })),
  );
  await settleUntil(() => vi.mocked(client.contentUrl).mock.calls.length > 0);
  const call = vi.mocked(client.contentUrl).mock.calls[0]!;
  expect(call[3], 'content source is the OCR artifact').toBe('ocr');
});

it('views a plain digital PDF as the original without a source param', async () => {
  const { client } = await renderDocumentPage(makeDocument(version({})));
  await settleUntil(() => vi.mocked(client.contentUrl).mock.calls.length > 0);
  const call = vi.mocked(client.contentUrl).mock.calls[0]!;
  expect(call[3], 'no source param for the original').toBeUndefined();
});

it('views a ready DOCX through the rendition with the fidelity notice', async () => {
  const { view, client } = await renderDocumentPage(
    makeDocument(
      version({
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        previewState: 'ready',
      }),
    ),
  );
  await settleUntil(() => vi.mocked(client.contentUrl).mock.calls.length > 0);
  const call = vi.mocked(client.contentUrl).mock.calls[0]!;
  expect(call[3], 'docx resolves through the rendition').toBe('rendition');
  await settleUntil(
    () => view.container.querySelector('[data-rendition-notice]') !== null,
  );
  expect(view.container.textContent).toContain(
    'Preview rendition — layout may differ slightly from the original Word file. Download gives you the original .docx.',
  );
});

it('views images through the rendition with single-image chrome', async () => {
  const { client } = await renderDocumentPage(
    makeDocument(version({ mediaType: 'image/jpeg', pageCount: 1 })),
  );
  await settleUntil(() => vi.mocked(client.contentUrl).mock.calls.length > 0);
  expect(vi.mocked(client.contentUrl).mock.calls[0]![3]).toBe('rendition');
});

it('shows the preparing panel while the DOCX preview converts', async () => {
  const { view } = await renderDocumentPage(
    makeDocument(
      version({
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        previewState: 'preparing',
      }),
    ),
  );
  await settleUntil(
    () => view.container.querySelector('[data-preview-preparing]') !== null,
  );
  expect(view.container.textContent).toContain(
    'Preparing the preview — the document is already ready and passed the malware scan. Download the original to read it now.',
  );
  const actions = [...view.container.querySelectorAll('button, a')].map((el) =>
    el.textContent?.trim(),
  );
  expect(actions).toContain('Download');
  expect(actions).toContain('Back to documents');
});

it('shows the unavailable panel with retry for editors, without for viewers', async () => {
  const doc = makeDocument(
    version({
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      previewState: 'unavailable',
    }),
  );
  const editor = await renderDocumentPage(doc, 'editor');
  await settleUntil(
    () =>
      editor.view.container.querySelector('[data-preview-unavailable]') !==
      null,
  );
  expect(editor.view.container.textContent).toContain(
    'The preview could not be prepared — the conversion service reported an error. The file itself is ready and passed the malware scan: download it to read it, or retry the preview.',
  );
  const retry = editor.view.container.querySelector('[data-retry-preview]');
  expect(retry, 'editor sees retry preview').toBeTruthy();
  retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(vi.mocked(editor.client.retryPreview).mock.calls.length).toBe(1);
  await editor.view.unmount();
  document.body.innerHTML = '';
  const viewer = await renderDocumentPage(doc, 'viewer');
  await settleUntil(
    () =>
      viewer.view.container.querySelector('[data-preview-unavailable]') !==
      null,
  );
  expect(
    viewer.view.container.querySelector('[data-retry-preview]'),
    'viewer never sees retry preview',
  ).toBeNull();
});

// ---------- viewer notices inside PdfViewer ----------

function viewerProps(overrides: Record<string, unknown> = {}) {
  return {
    document: fakeHandle(20),
    initialPage: 1,
    ...overrides,
  };
}

it('renders the OCR running notice with verbatim r20 copy', async () => {
  const view = await render(
    <PdfViewer
      {...viewerProps()}
      ocrNotice={{ kind: 'running', done: 7, total: 20 }}
    />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 20'));
  const notice = view.container.querySelector('[data-ocr-progress]');
  expect(notice, 'running notice renders').toBeTruthy();
  expect(notice!.textContent).toContain(
    'Reading scanned pages — 7 of 20. Text becomes searchable as pages finish; the document is already usable.',
  );
});

it('renders the low-confidence notice naming pages and the per-page flag', async () => {
  const view = await render(
    <PdfViewer
      {...viewerProps({ initialPage: 4 })}
      ocrNotice={{ kind: 'lowconf', pages: [4, 7] }}
    />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 20'));
  const notice = view.container.querySelector('[data-ocr-lowconf-notice]');
  expect(notice, 'lowconf notice renders').toBeTruthy();
  expect(notice!.textContent).toContain(
    'Text on pages 4 and 7 was read with low confidence — verify citations against the scan. All pages are searchable.',
  );
  const flag = view.container.querySelector('[data-lowconf-page]');
  expect(flag, 'the current low-confidence page carries the flag').toBeTruthy();
  expect(flag!.textContent).toContain(
    'Text on this page was read with low confidence — verify citations against the scan.',
  );
});

it('renders the not-read notice with composed counts and retry for editors', async () => {
  const onRetryOcr = vi.fn();
  const view = await render(
    <PdfViewer
      {...viewerProps()}
      ocrNotice={{ kind: 'not-read', failedPages: 1, overLimitPages: 2 }}
      onRetryOcr={onRetryOcr}
    />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 20'));
  const notice = view.container.querySelector('[data-ocr-notread]');
  expect(notice, 'not-read notice renders').toBeTruthy();
  expect(notice!.textContent).toContain(
    "3 scanned pages couldn't be read: OCR failed on 1 page and 2 are over the 500-page OCR limit. Their text isn't searchable.",
  );
  const retry = [...notice!.querySelectorAll('button')].find((el) =>
    el.textContent?.includes('Retry OCR'),
  );
  expect(
    retry,
    'retry action renders when the handler is provided',
  ).toBeTruthy();
  retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(onRetryOcr.mock.calls.length).toBe(1);
});

it('omits the retry action when no handler is provided (viewers)', async () => {
  const view = await render(
    <PdfViewer
      {...viewerProps()}
      ocrNotice={{ kind: 'not-read', failedPages: 1, overLimitPages: 0 }}
    />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 20'));
  const notice = view.container.querySelector('[data-ocr-notread]');
  expect(notice!.textContent).toContain(
    "1 scanned page couldn't be read: OCR failed on 1 page. Their text isn't searchable.",
  );
  expect(notice!.querySelector('button')).toBeNull();
});

it('replaces the page navigation with Single image chrome for one-page images', async () => {
  const view = await render(
    <PdfViewer {...viewerProps()} document={fakeHandle(1)} singleImage />,
  );
  await settleUntil(() => view.container.textContent!.includes('Single image'));
  expect(view.container.textContent).toContain('Single image');
  expect(
    view.container.querySelector('input[aria-label="Page number"]'),
    'no page input for a single image',
  ).toBeNull();
  expect(view.container.querySelector('[data-image-page]')).toBeTruthy();
});

it('keeps the legacy low-text notice honest for pre-enrichment versions', async () => {
  // Transitional ruling: versions OCR has not reached yet (not_needed with
  // low-text pages) keep the r19 notice minus the stale release promise.
  const view = await render(
    <PdfViewer {...viewerProps()} lowTextPages={[2, 3]} />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 20'));
  expect(view.container.textContent).toContain(
    'No text on 2 pages of this document — scanned pages are not searchable yet.',
  );
  expect(view.container.textContent).not.toContain('later release');
});

it('renders nothing while the breakpoint is unresolved, notices included', async () => {
  // Step-3 discipline: the unresolved window must paint no chrome at all —
  // the enrichment notices ride the same gate as the toolbar.
  mockIsMobile.current = undefined;
  const view = await render(
    <PdfViewer
      document={fakeHandle(20)}
      initialPage={1}
      ocrNotice={{ kind: 'running', done: 7, total: 20 }}
    />,
  );
  await settle();
  expect(view.container.textContent ?? '').toBe('');
  mockIsMobile.current = 'real';
});

it('hides the viewer not-read notice when the retry refetch returns queued OCR', async () => {
  const failedDoc = makeDocument(
    version({ ocrState: 'failed', ocrPagesDone: 0, ocrPagesTotal: 1 }),
  );
  const queuedDoc = makeDocument(
    version({ ocrState: 'queued', ocrPagesDone: 0, ocrPagesTotal: 1 }),
  );
  const client = clientWith(
    { items: [failedDoc], pageInfo: { nextCursor: null } },
    failedDoc,
  );
  vi.mocked(client.detail)
    .mockResolvedValueOnce(failedDoc)
    .mockResolvedValue(queuedDoc);
  const view = await render(
    tree(
      <DocumentPageView
        client={client}
        projectId={projectId}
        documentId={docId}
        matter={{ name: 'Matter', access: 'editor' }}
        userId={uploaderId}
        loadDocument={async () => fakeHandle(20)}
      />,
    ),
  );
  await settleUntil(
    () => view.container.querySelector('[data-ocr-notread]') !== null,
  );
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    el.textContent?.includes('Retry OCR'),
  )!;
  retry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settleUntil(
    () => view.container.querySelector('[data-ocr-notread]') === null,
  );
  expect(vi.mocked(client.retryOcr).mock.calls.length).toBe(1);
  expect(vi.mocked(client.detail).mock.calls.length).toBeGreaterThanOrEqual(2);
  await view.unmount();
});

// ---------- upload dialog copy ----------

it('the r20 copy module pins the upload dialog strings verbatim', async () => {
  // The upload dialog copy lives in one place; the spec pins the exact
  // strings the dialog must use so a drift fails here first.
  const mod = await import('../src/components/matters/documents/upload-copy');
  expect(mod.UPLOAD_DROP_LINE).toBe(
    'Drop PDF, DOCX, DOC, PNG, JPEG, or TIFF files here',
  );
  expect(mod.UPLOAD_LIMITS_LINE).toBe(
    'PDF, Word, or images · 50 MB per file · 20 files · 500 MB per batch',
  );
});
