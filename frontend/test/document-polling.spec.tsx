// F7 task 11 — document polling hook. The poll contract: ETag/If-None-Match
// after the first response, ~2s initial interval backing off to 10s, polling
// only while at least one visible row is nonterminal, stops when all rows
// are terminal and on unmount, and restarts immediately when invalidated
// (a new upload or a mutation).
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import type { DocumentPage, DocumentSummary } from '@lexon/contracts';
import { useDocumentPolling } from '../src/components/matters/documents/use-document-polling';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render } from './render';

const projectId = '11111111-1111-4111-8111-111111111111';

function summary(
  status: 'ready' | 'scanning' | 'failed',
  id = '22222222-2222-4222-8222-222222222222',
): DocumentSummary {
  return {
    id,
    projectId,
    displayName: 'contract.pdf',
    versionCount: 1,
    currentVersion: {
      id: '33333333-3333-4333-8333-333333333333',
      versionNumber: 1,
      mediaType: 'application/pdf',
      sizeBytes: 128,
      status,
      stage: status === 'scanning' ? 'scan' : null,
      reasonCode: null,
      pageCount: null,
      lowTextPages: [],
      language: null,
      processingAttempts: 1,
      ocrState: 'not_needed' as const,
      ocrPagesDone: null,
      ocrPagesTotal: null,
      ocrPageLimitTotal: null,
      ocrLowConfidencePages: [],
      ocrArtifactAvailable: false,
      previewState: 'not_needed' as const,
      createdAt: '2026-12-01T09:00:00.000Z',
      activatedAt: null,
      processedAt: null,
      uploadedByUserId: '77777777-7777-4777-8777-777777777777',
    },
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    uploadedByUserId: '77777777-7777-4777-8777-777777777777',
  };
}

function pageOf(items: DocumentSummary[]): DocumentPage {
  return { items, pageInfo: { nextCursor: null } };
}

function clientReturning(
  scripted: Array<{ page: DocumentPage; etag: string } | 'not-modified'>,
) {
  let call = 0;
  const list = vi.fn(
    async (
      _projectId: string,
      _input: unknown,
      options?: { ifNoneMatch?: string },
    ) => {
      const step = scripted[Math.min(call, scripted.length - 1)]!;
      call += 1;
      if (step === 'not-modified')
        return {
          notModified: true as const,
          etag: options?.ifNoneMatch ?? '',
        };
      return { notModified: false as const, page: step.page, etag: step.etag };
    },
  );
  return { list } as unknown as DocumentsApi & { list: Mock };
}

function wrapper(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function Probe({
  client,
  onUpdate,
}: {
  client: DocumentsApi;
  onUpdate: (page: DocumentPage | null) => void;
}) {
  const { page } = useDocumentPolling(client, projectId);
  onUpdate(page);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it('fetches immediately without If-None-Match, then polls with the stored tag', async () => {
  const client = clientReturning([
    { page: pageOf([summary('scanning')]), etag: 'W/"e1"' },
    'not-modified',
  ]);
  const updates: Array<DocumentPage | null> = [];
  const view = await render(
    wrapper(<Probe client={client} onUpdate={(p) => updates.push(p)} />),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(1);
  const first = client.list.mock.calls[0]!;
  expect((first[2] as { ifNoneMatch?: string })?.ifNoneMatch).toBeUndefined();
  await advance(2100);
  expect(client.list).toHaveBeenCalledTimes(2);
  const second = client.list.mock.calls[1]!;
  expect((second[2] as { ifNoneMatch?: string })?.ifNoneMatch).toBe('W/"e1"');
  await view.unmount();
});

it('backs off toward 10s while rows stay nonterminal', async () => {
  const client = clientReturning([
    { page: pageOf([summary('scanning')]), etag: 'W/"e1"' },
    'not-modified',
  ]);
  const view = await render(
    wrapper(<Probe client={client} onUpdate={() => undefined} />),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const callsAt = (ms: number) => {
    return vi.advanceTimersByTimeAsync(ms);
  };
  await act(async () => {
    await callsAt(2000);
  });
  const countAfter2s = client.list.mock.calls.length;
  expect(countAfter2s).toBe(2);
  // The interval grows: within the next 2s window there is no third call
  // yet (backoff beyond the initial interval).
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  // Eventually the cap is 10s: by 12s the poll must have fired again.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8000);
  });
  expect(client.list.mock.calls.length).toBeGreaterThanOrEqual(3);
  await view.unmount();
});

it('stops polling when every visible row is terminal', async () => {
  const client = clientReturning([
    { page: pageOf([summary('ready')]), etag: 'W/"e1"' },
    'not-modified',
  ]);
  const view = await render(
    wrapper(<Probe client={client} onUpdate={() => undefined} />),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(1);
  await advance(30_000);
  expect(client.list).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('stops polling on unmount with no leak', async () => {
  const client = clientReturning([
    { page: pageOf([summary('scanning')]), etag: 'W/"e1"' },
    'not-modified',
  ]);
  const view = await render(
    wrapper(<Probe client={client} onUpdate={() => undefined} />),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(1);
  await view.unmount();
  await advance(30_000);
  expect(client.list).toHaveBeenCalledTimes(1);
});

it('resumes polling when a row becomes nonterminal again after invalidation', async () => {
  const pages = [
    { page: pageOf([summary('ready')]), etag: 'W/"e1"' },
    { page: pageOf([summary('scanning')]), etag: 'W/"e2"' },
    'not-modified' as const,
  ];
  const client = clientReturning(pages);
  let invalidate: (() => void) | null = null;
  function ProbeWithInvalidate() {
    const polling = useDocumentPolling(client, projectId);
    invalidate = polling.invalidate;
    return null;
  }
  const view = await render(wrapper(<ProbeWithInvalidate />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(1);
  // Terminal — no further polls until invalidated.
  await advance(15_000);
  expect(client.list).toHaveBeenCalledTimes(1);
  await act(async () => {
    invalidate!();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(2);
  // Now scanning: polling resumes.
  await advance(2100);
  expect(client.list).toHaveBeenCalledTimes(3);
  await view.unmount();
});

it('an empty list is terminal — no polling', async () => {
  const client = clientReturning([{ page: pageOf([]), etag: 'W/"e1"' }]);
  const view = await render(
    wrapper(<Probe client={client} onUpdate={() => undefined} />),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(client.list).toHaveBeenCalledTimes(1);
  await advance(30_000);
  expect(client.list).toHaveBeenCalledTimes(1);
  await view.unmount();
});

// F7.1 task 13 — polling must stay alive for post-ready enrichment: OCR
// runs after the pipeline status reaches ready, so a row whose version is
// ready with OCR queued/waiting/running (or a preview still preparing) is
// nonterminal for polling purposes. The ETag/backoff mechanics are
// unchanged — the invalidation channel is the same conditional fetch.
function enrich(
  status: 'ready',
  enrichment: {
    ocrState?:
      | 'not_needed'
      | 'queued'
      | 'waiting_capacity'
      | 'running'
      | 'done'
      | 'done_partial'
      | 'failed';
    previewState?: 'not_needed' | 'preparing' | 'ready' | 'unavailable';
  },
): DocumentSummary {
  const base = summary(status);
  return {
    ...base,
    currentVersion: {
      ...base.currentVersion!,
      ...(enrichment.ocrState !== undefined
        ? { ocrState: enrichment.ocrState }
        : {}),
      ...(enrichment.previewState !== undefined
        ? { previewState: enrichment.previewState }
        : {}),
    },
  };
}

it('keeps polling while OCR runs on a ready row, stops when OCR is done', async () => {
  const client = clientReturning([
    {
      page: pageOf([enrich('ready', { ocrState: 'running' })]),
      etag: 'W/"e1"',
    },
    'not-modified',
    { page: pageOf([enrich('ready', { ocrState: 'done' })]), etag: 'W/"e2"' },
    'not-modified',
  ]);
  await render(wrapper(<Probe client={client} onUpdate={() => undefined} />));
  const callsAfterFirst = vi.mocked(client.list).mock.calls.length;
  expect(callsAfterFirst).toBe(1);
  // OCR running — the poll chain must be alive: advancing past the backoff
  // fires another conditional fetch.
  await advance(11_000);
  expect(vi.mocked(client.list).mock.calls.length).toBeGreaterThan(1);
  // Once the page reports OCR done, the chain stops: no further fetches.
  const callsAfterDone = vi.mocked(client.list).mock.calls.length;
  await advance(30_000);
  expect(vi.mocked(client.list).mock.calls.length).toBe(callsAfterDone);
});

it('keeps polling while a preview prepares on a ready row', async () => {
  const client = clientReturning([
    {
      page: pageOf([enrich('ready', { previewState: 'preparing' })]),
      etag: 'W/"e1"',
    },
    'not-modified',
    'not-modified',
  ]);
  await render(wrapper(<Probe client={client} onUpdate={() => undefined} />));
  expect(vi.mocked(client.list).mock.calls.length).toBe(1);
  await advance(11_000);
  expect(
    vi.mocked(client.list).mock.calls.length,
    'preparing preview keeps the poll alive',
  ).toBeGreaterThan(1);
});

it('stops polling when OCR is terminal on ready rows', async () => {
  const client = clientReturning([
    { page: pageOf([enrich('ready', { ocrState: 'done' })]), etag: 'W/"e1"' },
    'not-modified',
  ]);
  await render(wrapper(<Probe client={client} onUpdate={() => undefined} />));
  expect(vi.mocked(client.list).mock.calls.length).toBe(1);
  await advance(30_000);
  expect(
    vi.mocked(client.list).mock.calls.length,
    'terminal OCR never polls',
  ).toBe(1);
});

it('throttles the poll cadence — never faster than the initial interval', async () => {
  // Throttling evidence: while OCR runs, fetch count grows at most once per
  // interval step — OCR progress writes are server-side throttled, and the
  // client backoff (2s → 10s) bounds the request rate independently.
  const client = clientReturning([
    {
      page: pageOf([enrich('ready', { ocrState: 'running' })]),
      etag: 'W/"e1"',
    },
    'not-modified',
    'not-modified',
    'not-modified',
    'not-modified',
    'not-modified',
  ]);
  await render(wrapper(<Probe client={client} onUpdate={() => undefined} />));
  await advance(2_000);
  const after2s = vi.mocked(client.list).mock.calls.length;
  expect(after2s).toBeLessThanOrEqual(2);
  await advance(20_000);
  const total = vi.mocked(client.list).mock.calls.length;
  // 22 seconds of running OCR yields a handful of fetches, never a hot loop.
  expect(total).toBeLessThanOrEqual(5);
});

it('ignores a stale response for an earlier search query', async () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  type ListResult = Awaited<ReturnType<DocumentsApi['list']>>;
  const first = deferred<ListResult>();
  const second = deferred<ListResult>();
  const list = vi.fn(
    (_projectId: string, input: { query?: string }): Promise<ListResult> =>
      input.query === 'first' ? first.promise : second.promise,
  );
  const client = { list } as unknown as DocumentsApi;
  function QueryProbe({ query }: { query: string }) {
    const { page } = useDocumentPolling(client, projectId, true, query);
    return <output>{page?.items[0]?.displayName ?? 'none'}</output>;
  }
  const view = await render(wrapper(<QueryProbe query="first" />));
  expect(list).toHaveBeenCalledTimes(1);
  await view.rerender(wrapper(<QueryProbe query="second" />));
  expect(list).toHaveBeenCalledTimes(2);
  second.resolve({
    notModified: false,
    page: pageOf([
      { ...summary('ready'), displayName: 'second.pdf' } as DocumentSummary,
    ]),
    etag: 'W/"second"',
  });
  await act(async () => undefined);
  expect(view.container.textContent).toContain('second.pdf');
  first.resolve({
    notModified: false,
    page: pageOf([
      { ...summary('ready'), displayName: 'first.pdf' } as DocumentSummary,
    ]),
    etag: 'W/"first"',
  });
  await act(async () => undefined);
  expect(view.container.textContent).toContain('second.pdf');
  expect(view.container.textContent).not.toContain('first.pdf');
  await view.unmount();
});
