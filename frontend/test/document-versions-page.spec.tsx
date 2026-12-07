// F7 task 12 / prototype r19 — the versions view: the versions table as
// the main content with the current version tagged and the count footer.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DocumentDetail, DocumentVersionPage } from '@lexon/contracts';
import { DocumentVersionsPage } from '../src/components/matters/documents/document-versions-page';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render, settleUntil } from './render';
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
  expect(view.container.textContent).toContain('current');
  const v2row = [...view.container.querySelectorAll('tr')].find((el) =>
    el.textContent?.includes('v2'),
  );
  expect(v2row?.textContent).toContain('current');
  const v1row = [...view.container.querySelectorAll('tr')].find(
    (el) => el.textContent?.includes('v1') && !el.textContent?.includes('v2'),
  );
  expect(v1row?.textContent ?? '').not.toContain('current');
  // The r19 count footer.
  expect(view.container.textContent).toContain('2 versions');
  await view.unmount();
});

it('deleted or inaccessible documents land on the not-found panel', async () => {
  const client = clientWith(new Error('not found'), {
    items: [],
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
    (view.container.textContent ?? '').includes('Document not found'),
  );
  expect(view.container.textContent).toContain('Back to the matter');
  await view.unmount();
});
