import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentPage,
  DocumentSummary,
  DocumentVersionSummary,
  LegalHoldListResponse,
} from '@lexon/contracts';
import { DocumentsCard } from '../../src/components/matters/documents/documents-card';
import type { DocumentsApi } from '../../src/lib/documents-api';
import { click, typeInto } from '../data-views/helpers';
import { render, settleUntil } from '../render';

const lifecycle = vi.hoisted(() => ({
  legalHolds: vi.fn(async (): Promise<LegalHoldListResponse> => ({
    items: [],
  })),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: lifecycle }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const queryText = 'akta pendirian yang tidak ada';

function version(): DocumentVersionSummary {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    versionNumber: 1,
    mediaType: 'application/pdf',
    sizeBytes: 2048,
    status: 'ready',
    stage: null,
    reasonCode: null,
    pageCount: 3,
    lowTextPages: [],
    language: 'ind',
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
    uploadedByUserId: '77777777-7777-4777-8777-777777777777',
  };
}

function documentRow(): DocumentSummary {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    projectId,
    displayName: 'Akta Pendirian.pdf',
    versionCount: 1,
    currentVersion: version(),
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:05.000Z',
    uploadedByUserId: '77777777-7777-4777-8777-777777777777',
  };
}

function pageOf(items: DocumentSummary[]): DocumentPage {
  return { items, pageInfo: { nextCursor: null } };
}

function tree(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('flow 4: empty, filtered, failed, and recovered matter documents list', () => {
  it('keeps the states truthful for Sengketa Sewa Ruko', async () => {
    let online = true;
    let recoverWithContent = false;
    let retryGate: Promise<void> = Promise.resolve();
    const list = vi.fn(async (project: string, input: { query?: string }) => {
      void project;
      void input;
      if (!online) throw new TypeError('network offline');
      await retryGate;
      return {
        notModified: false as const,
        page: pageOf(recoverWithContent ? [documentRow()] : []),
        etag: 'W/"flow4"',
      };
    });
    const client = {
      list,
      detail: vi.fn(),
      versions: vi.fn(),
      rename: vi.fn(),
      retry: vi.fn(),
      delete: vi.fn(),
      createUploadSession: vi.fn(),
      getUploadSession: vi.fn(),
      completeUploadFile: vi.fn(),
      cancelUploadSession: vi.fn(),
      downloadUrl: vi.fn(),
      contentUrl: vi.fn(),
    } as unknown as DocumentsApi;

    const view = await render(
      tree(
        <main aria-label="Sengketa Sewa Ruko">
          <DocumentsCard client={client} projectId={projectId} access="owner" />
        </main>,
      ),
    );
    await settleUntil(
      () => view.container.textContent?.includes('No documents yet') === true,
    );
    expect(view.container.textContent).toContain('Upload documents');

    const search = view.container.querySelector<HTMLInputElement>(
      'input[aria-label="Search documents"]',
    );
    expect(search, 'documents search input').not.toBeNull();
    await typeInto(search!, queryText);
    await settleUntil(
      () =>
        view.container.textContent?.includes(
          `No documents match “${queryText}”`,
        ) === true,
    );
    expect(view.container.textContent).not.toContain('No documents yet');
    expect(list.mock.calls.some(([, input]) => input.query === queryText)).toBe(
      true,
    );

    const reset = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('Reset filters'),
    ) as HTMLButtonElement;
    await click(reset);
    await settleUntil(
      () => view.container.textContent?.includes('No documents yet') === true,
    );

    online = false;
    await typeInto(search!, queryText);
    await settleUntil(
      () => view.container.querySelector('[data-slot="error-state"]') !== null,
    );
    expect(view.container.textContent).toContain(
      'We could not load documents.',
    );
    expect(search!.value).toBe(queryText);
    expect(view.container.textContent).not.toContain('No documents yet');

    const tryAgain = () =>
      Array.from(view.container.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Try again'),
      ) as HTMLButtonElement;
    await click(tryAgain());
    await settleUntil(() => tryAgain().disabled === false);
    expect(
      view.container.querySelector('[data-slot="error-state"]'),
    ).not.toBeNull();
    expect(
      view.container.querySelector('[data-slot="empty-state"]'),
    ).toBeNull();
    expect(view.container.textContent).not.toContain('No documents yet');

    online = true;
    recoverWithContent = true;
    let openGate!: () => void;
    retryGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    await click(tryAgain());
    await settleUntil(
      () =>
        view.container.querySelector('[data-slot="loading-state"]') !== null,
    );
    expect(
      view.container.querySelectorAll('[data-slot="loading-state-row"]').length,
    ).toBeGreaterThan(0);
    expect(
      view.container.querySelector('[data-slot="empty-state"]'),
    ).toBeNull();
    openGate();
    await settleUntil(
      () => view.container.textContent?.includes('Akta Pendirian.pdf') === true,
    );
    expect(search!.value).toBe(queryText);
    expect(
      view.container.querySelector('[data-slot="error-state"]'),
    ).toBeNull();
    expect(
      view.container.querySelector('[data-slot="empty-state"]'),
    ).toBeNull();
    await view.unmount();
  });

  it('tree-capable browsing still enters the error state when a repeated search request fails', async () => {
    let offline = false;
    const list = vi.fn(async () => {
      if (offline) throw new TypeError('network offline');
      return {
        notModified: false as const,
        page: pageOf([]),
        etag: 'W/"tree-flow4"',
      };
    });
    const folderTree = vi.fn(async () => ({
      folder: null,
      breadcrumbs: [],
      folders: [],
      documents: { items: [], pageInfo: { nextCursor: null } },
    }));
    const client = {
      list,
      folderTree,
      detail: vi.fn(),
      versions: vi.fn(),
      rename: vi.fn(),
      retry: vi.fn(),
      delete: vi.fn(),
      createUploadSession: vi.fn(),
      getUploadSession: vi.fn(),
      completeUploadFile: vi.fn(),
      cancelUploadSession: vi.fn(),
      downloadUrl: vi.fn(),
      contentUrl: vi.fn(),
    } as unknown as DocumentsApi;

    const view = await render(
      tree(
        <DocumentsCard client={client} projectId={projectId} access="owner" />,
      ),
    );
    await settleUntil(
      () => view.container.textContent?.includes('No documents yet') === true,
    );
    const search = view.container.querySelector<HTMLInputElement>(
      'input[aria-label="Search documents"]',
    )!;
    await typeInto(search, queryText);
    await settleUntil(
      () =>
        view.container.textContent?.includes(
          `No documents match “${queryText}”`,
        ) === true,
    );
    const reset = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('Reset filters'),
    ) as HTMLButtonElement;
    await click(reset);
    await settleUntil(
      () => view.container.textContent?.includes('No documents yet') === true,
    );

    offline = true;
    await typeInto(search, queryText);
    await settleUntil(
      () => view.container.querySelector('[data-slot="error-state"]') !== null,
    );
    expect(view.container.textContent).toContain(
      'We could not load documents.',
    );
    expect(view.container.textContent).not.toContain('No documents yet');
    await view.unmount();
  });
});
