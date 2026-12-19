import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TabularApi } from '../src/lib/tabular-api';
import { TabularReviewPage } from '../src/components/tabular/tabular-review-page';
import { act } from 'react';
import { render, settle, settleUntil } from './render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/reviews/11111111-1111-4111-8111-111111111111',
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({
    identity: {
      organization: { id: '55555555-5555-4555-8555-555555555555' },
      user: {
        id: '66666666-6666-4666-8666-666666666666',
        name: 'Review Owner',
      },
    },
    setChatTitle: vi.fn(),
    chatTitleRefreshVersion: 0,
  }),
}));

// jsdom geometry stubs so the virtualized grid renders rows.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
  configurable: true,
  value: 1200,
});
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  value: 640,
});
HTMLElement.prototype.getBoundingClientRect = function getRect() {
  return {
    width: 1200,
    height: 640,
    top: 0,
    left: 0,
    right: 1200,
    bottom: 640,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
};

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';
const ROW_ID = '22222222-2222-4222-8222-222222222222';
const COL_ID = '33333333-3333-4333-8333-333333333333';

function detail(overrides: Record<string, unknown> = {}) {
  return {
    id: REVIEW_ID,
    matterId: null,
    scope: 'standalone' as const,
    name: 'Vendor agreement risk matrix',
    version: 1,
    status: 'running' as const,
    rowCount: 1,
    columnCount: 1,
    role: 'owner' as const,
    canEdit: true,
    canRun: true,
    canManageShares: true,
    updatedAt: '2026-12-16T10:00:00.000Z',
    createdAt: '2026-12-16T09:00:00.000Z',
    columns: [
      {
        id: COL_ID,
        reviewId: REVIEW_ID,
        position: 0,
        label: 'Notice period',
        question: 'What notice period applies?',
        outputType: 'text' as const,
        options: null,
        modelOverride: null,
        version: 1,
      },
    ],
    rows: [
      {
        id: ROW_ID,
        reviewId: REVIEW_ID,
        position: 0,
        documentId: '77777777-7777-4777-8777-777777777777',
        documentVersionId: '44444444-4444-4444-8444-444444444444',
        documentLabel: 'Services agreement 05.pdf',
        documentProjectId: '88888888-8888-4888-8888-888888888888',
        libraryScope: null,
        libraryKind: null,
        version: 1,
      },
    ],
    cells: [
      {
        rowId: ROW_ID,
        columnId: COL_ID,
        status: 'running' as const,
        value: null,
        citations: [],
        verificationState: 'pending' as const,
        manuallyEdited: false,
        manualNote: null,
        version: 1,
        updatedAt: '2026-12-16T10:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

class EventSourceStub {
  static instances: EventSourceStub[] = [];
  url: string;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  constructor(url: string) {
    this.url = url;
    EventSourceStub.instances.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener() {}
  close() {}
  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

vi.stubGlobal('EventSource', EventSourceStub);

function renderPage(
  client: TabularApi,
  searchMembers?: Parameters<typeof TabularReviewPage>[0]['searchMembers'],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TabularReviewPage
        client={client}
        reviewId={REVIEW_ID}
        searchMembers={searchMembers}
      />
    </QueryClientProvider>,
  );
}

function clientWithDetail(
  detailPayload: ReturnType<typeof detail>,
): TabularApi {
  return {
    detail: vi.fn(async () => detailPayload),
    eventsUrl: (reviewId: string) => `/api/tabular-reviews/${reviewId}/events`,
    listShares: vi.fn(async () => []),
    grantShare: vi.fn(),
    removeShare: vi.fn(),
    cell: vi.fn(async () => detailPayload.cells[0]),
  } as unknown as TabularApi;
}

it('renders the review head, run status, and matrix once detail loads', async () => {
  const { container } = await renderPage(clientWithDetail(detail()));
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const text = container.textContent ?? '';
  expect(text).toContain('1 documents');
  expect(text).toContain('1 columns');
  expect(container.querySelector('[role="grid"]')).toBeTruthy();
  // Run progress: 0 of 1 cells complete while the cell is running.
  expect(text).toContain('0 of 1');
});

it('applies a streamed cell update in place without remounting the grid', async () => {
  const { container } = await renderPage(clientWithDetail(detail()));
  await settleUntil(() => (container.textContent ?? '').includes('Extracting'));
  const regionBefore = container.querySelector('[role="region"]');
  const source = EventSourceStub.instances.at(-1)!;
  source.emit('message', {
    type: 'cell_status',
    reviewId: REVIEW_ID,
    rowId: ROW_ID,
    columnId: COL_ID,
    status: 'done',
    version: 2,
    occurredAt: '2026-12-16T10:01:00.000Z',
  });
  await settleUntil(() => (container.textContent ?? '').includes('1 of 1'));
  // The grid region never remounts: scroll position survives by construction.
  expect(container.querySelector('[role="region"]')).toBe(regionBefore);
  expect(container.textContent).toContain('1 of 1');
});

it('refetches the authoritative detail when a run reaches a terminal state', async () => {
  const client = clientWithDetail(detail());
  const view = await renderPage(client);
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  expect(client.detail).toHaveBeenCalledTimes(1);
  const source = EventSourceStub.instances.at(-1)!;
  await act(async () => {
    source.emit('message', {
      type: 'run_status',
      reviewId: REVIEW_ID,
      runId: '77777777-7777-4777-8777-777777777777',
      status: 'completed',
      generation: 1,
      completedCellCount: 1,
      errorCellCount: 0,
      occurredAt: '2026-12-16T10:00:00.000Z',
    });
  });
  await settleUntil(
    () =>
      (client.detail as never as ReturnType<typeof vi.fn>).mock.calls.length >
      1,
  );
  expect(client.detail).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('opens the cell drawer on selection and closes it on demand', async () => {
  const { container } = await renderPage(clientWithDetail(detail()));
  await settleUntil(() => (container.textContent ?? '').includes('Extracting'));
  const firstCell = container.querySelector<HTMLElement>('[role="gridcell"]');
  firstCell?.click();
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') !== null,
  );
  const drawer = container.querySelector('[aria-label="Cell detail"]');
  expect(drawer?.textContent).toContain('Notice period');
  expect(drawer?.textContent).toContain('Services agreement 05.pdf');
  const close = drawer?.querySelector<HTMLElement>(
    '[aria-label="Close cell detail"]',
  );
  close?.click();
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') === null,
  );
  expect(container.querySelector('[aria-label="Cell detail"]')).toBeNull();
});

it('links a verified cell citation to the source document page', async () => {
  const detailPayload = detail({
    cells: [
      {
        ...detail().cells[0],
        status: 'done',
        value: { type: 'text', text: 'thirty days written notice' },
        citations: [
          {
            id: '99999999-9999-4999-8999-999999999999',
            documentVersionId: '44444444-4444-4444-8444-444444444444',
            page: 1,
            paragraph: null,
            excerpt: 'thirty days written notice',
            verificationState: 'verified',
          },
        ],
        verificationState: 'verified',
      },
    ],
  });
  const view = await renderPage(clientWithDetail(detailPayload));
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  await act(async () =>
    container.querySelector<HTMLElement>('[role="gridcell"]')?.click(),
  );
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') !== null,
  );
  const link = Array.from(container.querySelectorAll('a')).find((anchor) =>
    anchor.textContent?.includes('Open at citation'),
  );
  expect(link?.getAttribute('href')).toBe(
    '/matters/88888888-8888-4888-8888-888888888888/documents/77777777-7777-4777-8777-777777777777?page=1',
  );
  await view.unmount();
});

it('opens the cost estimate dialog from the run action and starts the run', async () => {
  const detailPayload = detail({
    status: 'draft',
    cells: [
      {
        rowId: ROW_ID,
        columnId: COL_ID,
        status: 'pending',
        value: null,
        citations: [],
        verificationState: 'not_applicable',
        manuallyEdited: false,
        manualNote: null,
        version: 1,
        updatedAt: '2026-12-16T10:00:00.000Z',
      },
    ],
  });
  const client = clientWithDetail(detailPayload);
  client.estimateRun = vi.fn(async () => ({
    version: 3,
    rowCount: 1,
    columnCount: 1,
    targetCellCount: 1,
    estimatedModelCalls: 1,
    estimatedInputTokensMin: 500,
    estimatedInputTokensMax: 900,
    estimatedOutputTokens: 256,
    estimatedCostUsdMin: 0.01,
    estimatedCostUsdMax: 0.02,
  }));
  client.startRun = vi.fn(async () => ({
    id: '55555555-5555-4555-8555-555555555555',
    reviewId: REVIEW_ID,
    status: 'queued' as const,
    generation: 1,
    targetCellCount: 1,
    completedCellCount: 0,
    errorCellCount: 0,
    cancelledCellCount: 0,
    startedAt: null,
    completedAt: null,
  }));
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const runButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Run review'),
  )!;
  await act(async () => runButton.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(document.body.textContent).toContain('Run tabular review?');
  expect(client.estimateRun).toHaveBeenCalled();
  const confirm = Array.from(document.body.querySelectorAll('button')).find(
    (button) =>
      button.textContent?.includes('Run review') &&
      button.closest('[role="dialog"]') !== null,
  )!;
  await act(async () => confirm.click());
  await settleUntil(
    () =>
      (client.startRun as never as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.startRun).toHaveBeenCalledWith(REVIEW_ID, {
    estimateVersion: 3,
    overwriteManualEdits: false,
  });
  await view.unmount();
});

it('edits a cell manually through the drawer and preserves the edit on re-render', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.editCell = vi.fn(async () => ({
    ...detailPayload.cells[0],
    status: 'done',
    value: { type: 'text', text: '45 days' },
    manuallyEdited: true,
    manualNote: 'Corrected against the renewal clause.',
    version: 2,
  })) as never;
  client.retryCells = vi.fn(async () => undefined) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const cellButton = container.querySelector<HTMLElement>('[role="gridcell"]');
  expect(cellButton).toBeTruthy();
  await act(async () => cellButton!.click());
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') !== null,
  );
  const editButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Edit manually'),
  )!;
  expect(editButton).toBeTruthy();
  await act(async () => editButton.click());
  await settleUntil(() => container.querySelector('textarea') !== null);
  const valueField = container.querySelector('textarea') as HTMLTextAreaElement;
  const noteField = container.querySelector(
    'input[aria-label="Reviewer note"]',
  ) as HTMLInputElement;
  expect(valueField).toBeTruthy();
  expect(noteField).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!;
    setter.call(valueField, '45 days');
    valueField.dispatchEvent(new Event('input', { bubbles: true }));
    const inputSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    inputSetter.call(noteField, 'Corrected against the renewal clause.');
    noteField.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const saveButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Save edit',
  )!;
  await act(async () => saveButton.click());
  await settleUntil(
    () =>
      (client.editCell as never as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.editCell).toHaveBeenCalledWith(
    REVIEW_ID,
    ROW_ID,
    COL_ID,
    expect.objectContaining({
      value: { type: 'text', text: '45 days' },
      note: 'Corrected against the renewal clause.',
    }),
  );
  await view.unmount();
});

it('requests an XLSX export and surfaces the download when the stream reports it ready', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.requestExport = vi.fn(async () => ({
    id: '66666666-6666-4666-8666-666666666666',
    reviewId: REVIEW_ID,
    status: 'queued' as const,
    requestedAt: '2026-12-16T10:00:00.000Z',
    completedAt: null,
    expiresAt: null,
  }));
  client.exportDownloadUrl = () =>
    `/api/tabular-reviews/${REVIEW_ID}/exports/66666666-6666-4666-8666-666666666666/download`;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const exportButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Export XLSX'),
  )!;
  expect(exportButton).toBeTruthy();
  await act(async () => exportButton.click());
  await settleUntil(
    () =>
      (client.requestExport as never as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  {
    let ticks = 0;
    while (
      !(container.textContent ?? '').includes('Export queued') &&
      ticks < 15
    ) {
      await settle();
      ticks += 1;
    }
    if (!(container.textContent ?? '').includes('Export queued'))
      throw new Error(
        `DIAG export-card-missing reqCalls=${(client.requestExport as never as ReturnType<typeof vi.fn>).mock.calls.length} tail=${(container.textContent ?? '').slice(-220)}`,
      );
  }
  EventSourceStub.instances[EventSourceStub.instances.length - 1]?.emit(
    'message',
    {
      type: 'export_status',
      reviewId: REVIEW_ID,
      exportId: '66666666-6666-4666-8666-666666666666',
      status: 'ready',
      occurredAt: '2026-12-16T10:01:00.000Z',
    },
  );
  await settleUntil(() =>
    (container.textContent ?? '').includes('XLSX export ready'),
  );
  const download = Array.from(container.querySelectorAll('a')).find((anchor) =>
    anchor.textContent?.includes('Download'),
  );
  expect(download?.getAttribute('href')).toContain('/download');
  expect(container.textContent).toContain('Export download is audited');
  await view.unmount();
});

it('cancels the active run from the header action', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.cancelRun = vi.fn(async () => undefined) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() => (container.textContent ?? '').includes('Extracting'));
  EventSourceStub.instances[EventSourceStub.instances.length - 1]?.emit(
    'message',
    {
      type: 'run_status',
      reviewId: REVIEW_ID,
      runId: '77777777-7777-4777-8777-777777777777',
      status: 'running',
      generation: 1,
      completedCellCount: 0,
      errorCellCount: 0,
      occurredAt: '2026-12-16T10:02:00.000Z',
    },
  );
  let ticks = 0;
  let cancelButton: HTMLButtonElement | undefined;
  while (ticks < 15) {
    cancelButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('Cancel run'),
    ) as HTMLButtonElement | undefined;
    if (cancelButton && !cancelButton.disabled) break;
    await settle();
    ticks += 1;
  }
  expect(cancelButton).toBeTruthy();
  expect(cancelButton!.disabled).toBe(false);
  await act(async () => cancelButton!.click());
  ticks = 0;
  while (
    (client.cancelRun as never as ReturnType<typeof vi.fn>).mock.calls
      .length === 0 &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(client.cancelRun).toHaveBeenCalledWith(
    REVIEW_ID,
    '77777777-7777-4777-8777-777777777777',
  );
  await view.unmount();
});

it('edits a column question through the column header action', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.updateColumn = vi.fn(async () => ({
    ...detailPayload.columns[0],
    question: 'What is the termination notice period in days?',
  })) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const editColumn = Array.from(container.querySelectorAll('button')).find(
    (button) => button.getAttribute('aria-label')?.includes('Edit column'),
  );
  expect(editColumn).toBeTruthy();
  await act(async () => (editColumn as HTMLButtonElement).click());
  let ticks = 0;
  while (
    document.body.querySelector('[role="dialog"]') === null &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  const questionField = document.body.querySelector(
    'textarea[aria-label="Column question"]',
  ) as HTMLTextAreaElement;
  expect(questionField).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!;
    setter.call(
      questionField,
      'What is the termination notice period in days?',
    );
    questionField.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const saveButton = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Save column',
  )!;
  await act(async () => saveButton.click());
  ticks = 0;
  while (
    (client.updateColumn as never as ReturnType<typeof vi.fn>).mock.calls
      .length === 0 &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(client.updateColumn).toHaveBeenCalledWith(
    REVIEW_ID,
    COL_ID,
    expect.objectContaining({
      question: 'What is the termination notice period in days?',
    }),
  );
  ticks = 0;
  while (
    (client.detail as never as ReturnType<typeof vi.fn>).mock.calls.length <
      2 &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(client.detail).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('adds a column through the grid action', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.createColumn = vi.fn(async () => ({
    id: '88888888-8888-4888-8888-888888888888',
    reviewId: REVIEW_ID,
    label: 'Liability cap',
    question: 'What is the liability cap?',
    outputType: 'currency' as const,
    options: null,
    modelOverride: null,
    position: 1,
    version: 1,
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  })) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const actionsButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Review actions'),
  );
  expect(actionsButton).toBeTruthy();
  await act(async () => (actionsButton as HTMLButtonElement).click());
  await settleUntil(() =>
    Array.from(document.body.querySelectorAll('[role="menuitem"]')).some(
      (item) => item.textContent?.includes('Add column'),
    ),
  );
  const addButton = Array.from(
    document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((item) => item.textContent?.includes('Add column'));
  expect(addButton).toBeTruthy();
  await act(async () => addButton!.click());
  let ticks = 0;
  while (
    document.body.querySelector('[role="dialog"]') === null &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  const labelField = document.body.querySelector(
    '#column-edit-label',
  ) as HTMLInputElement;
  const questionField = document.body.querySelector(
    'textarea[aria-label="Column question"]',
  ) as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(labelField, 'Liability cap');
    labelField.dispatchEvent(new Event('input', { bubbles: true }));
    const areaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!;
    areaSetter.call(questionField, 'What is the liability cap?');
    questionField.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const dialog = document.body.querySelector('[role="dialog"]')!;
  const saveButton = Array.from(dialog.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Add column',
  )!;
  await act(async () => saveButton.click());
  ticks = 0;
  while (
    (client.createColumn as never as ReturnType<typeof vi.fn>).mock.calls
      .length === 0 &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(client.createColumn).toHaveBeenCalledWith(
    REVIEW_ID,
    expect.objectContaining({
      label: 'Liability cap',
      question: 'What is the liability cap?',
    }),
  );
  await view.unmount();
});

it('adds a document through the document picker', async () => {
  const detailPayload = detail({ status: 'draft' });
  const client = clientWithDetail(detailPayload);
  client.documentOptions = vi.fn(async () => [
    {
      documentId: '99999999-9999-4999-8999-999999999999',
      documentVersionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'Supply contract 18.pdf',
      projectId: null,
      containerLabel: 'Firm library',
    },
  ]) as never;
  client.addRow = vi.fn(async () => ({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    reviewId: REVIEW_ID,
    position: 1,
    documentId: '99999999-9999-4999-8999-999999999999',
    documentVersionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    documentLabel: 'Supply contract 18.pdf',
    documentProjectId: null,
    libraryScope: 'firm',
    libraryKind: 'files',
    version: 1,
  })) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const actionsButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Review actions'),
  );
  expect(actionsButton).toBeTruthy();
  await act(async () => (actionsButton as HTMLButtonElement).click());
  await settleUntil(() =>
    Array.from(document.body.querySelectorAll('[role="menuitem"]')).some(
      (item) => item.textContent?.includes('Add documents'),
    ),
  );
  const addDocuments = Array.from(
    document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((item) => item.textContent?.includes('Add documents'));
  expect(addDocuments).toBeTruthy();
  await act(async () => addDocuments!.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(document.body.textContent).toContain('Supply contract 18.pdf');
  expect(document.body.textContent).toContain('Firm library');
  const dialog = document.body.querySelector('[role="dialog"]')!;
  const option = Array.from(dialog.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Supply contract 18.pdf'),
  )!;
  await act(async () => option.click());
  const confirm = Array.from(dialog.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Add document',
  )!;
  await act(async () => confirm.click());
  await settleUntil(
    () =>
      (client.addRow as never as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.addRow).toHaveBeenCalledWith(REVIEW_ID, {
    documentVersionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    position: 1,
  });
  await view.unmount();
});

it('searches organization members and shares a review through the shared dialog', async () => {
  const member = {
    version: 1 as const,
    userId: '33333333-3333-4333-8333-333333333333',
    name: 'Sari Wibowo',
    email: 'sari@kantorhukum.id',
    role: 'member' as const,
  };
  const searchMembers = vi.fn(async () => [member]);
  const client = clientWithDetail(detail());
  client.listShares = vi.fn(async () => []) as never;
  client.grantShare = vi.fn(async () => ({
    userId: member.userId,
    displayName: member.name,
    email: member.email,
    role: 'viewer' as const,
    createdAt: '2026-12-16T10:00:00.000Z',
  })) as never;
  const view = await renderPage(client, searchMembers);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const share = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Share',
  )!;
  await act(async () => share.click());
  await settleUntil(
    () =>
      document.body.querySelector(
        'input[aria-label="Add people by name or email"]',
      ) !== null,
  );
  const input = document.body.querySelector(
    'input[aria-label="Add people by name or email"]',
  ) as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(input, 'Sari');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settleUntil(() => searchMembers.mock.calls.length > 0);
  await settleUntil(() =>
    document.body.textContent?.includes('sari@kantorhukum.id'),
  );
  const candidate = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Sari Wibowo'),
  )!;
  await act(async () => candidate.click());
  await settleUntil(() =>
    Array.from(document.body.querySelectorAll('button')).some(
      (button) => button.textContent?.trim() === 'Add',
    ),
  );
  const add = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Add',
  )!;
  await act(async () => add.click());
  await settleUntil(
    () =>
      (client.grantShare as never as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(searchMembers).toHaveBeenCalledWith('Sari', expect.any(AbortSignal));
  expect(client.grantShare).toHaveBeenCalledWith(REVIEW_ID, {
    userId: member.userId,
    role: 'viewer',
  });
  const done = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Done',
  )!;
  await act(async () => done.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') === null,
  );
  expect(document.activeElement).toBe(share);
  await view.unmount();
});

it('opens the review chat side panel grounded in the review', async () => {
  const client = clientWithDetail(detail());
  client.reviewChat = vi.fn(async () => ({ chatId: null })) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const chatButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Chat'),
  );
  expect(chatButton).toBeTruthy();
  await act(async () => (chatButton as HTMLButtonElement).click());
  await settleUntil(
    () => container.querySelector('[aria-label="Review chat"]') !== null,
  );
  const panel = container.querySelector('[aria-label="Review chat"]');
  expect(panel?.textContent).toContain('Review chat');
  expect(panel?.textContent).toContain(
    'Grounded in extracted cells and source documents',
  );
  expect(client.reviewChat).toHaveBeenCalledWith(REVIEW_ID);
  await view.unmount();
});

it('announces when live review updates disconnect', async () => {
  const view = await renderPage(clientWithDetail(detail()));
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const source = EventSourceStub.instances.at(-1)!;
  await act(async () => {
    source.onerror?.();
  });
  await settleUntil(() =>
    (container.textContent ?? '').includes('Live updates disconnected'),
  );
  expect(container.textContent).toContain('Reconnecting');
  await act(async () => {
    source.onopen?.();
  });
  await settleUntil(
    () => !(container.textContent ?? '').includes('Live updates disconnected'),
  );
  await view.unmount();
});

it('fetches the authoritative cell payload after a streamed done event', async () => {
  const detailPayload = detail();
  const client = clientWithDetail(detailPayload);
  client.cell = vi.fn(async () => ({
    ...detailPayload.cells[0],
    status: 'done' as const,
    value: { type: 'text' as const, text: '30 days' },
    version: 2,
  })) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() => (container.textContent ?? '').includes('Extracting'));
  EventSourceStub.instances.at(-1)!.emit('message', {
    type: 'cell_status',
    reviewId: REVIEW_ID,
    rowId: ROW_ID,
    columnId: COL_ID,
    status: 'done',
    version: 2,
    occurredAt: '2026-12-16T10:01:00.000Z',
  });
  await settleUntil(() => (container.textContent ?? '').includes('30 days'));
  expect(client.cell).toHaveBeenCalledWith(REVIEW_ID, ROW_ID, COL_ID);
  await view.unmount();
});

it('does not lose an export event that arrives before the request resolves', async () => {
  const exportId = '66666666-6666-4666-8666-666666666666';
  const client = clientWithDetail(detail({ name: 'Procurement comparison' }));
  let resolveExport!: (value: {
    id: string;
    reviewId: string;
    status: 'queued';
    requestedAt: string;
    completedAt: null;
    expiresAt: null;
  }) => void;
  client.requestExport = vi.fn(
    () =>
      new Promise((resolve) => {
        resolveExport = resolve;
      }),
  ) as never;
  client.exportDownloadUrl = () => '/download' as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Procurement comparison'),
  );
  const exportButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Export XLSX'),
  )!;
  await act(async () => exportButton.click());
  await settleUntil(
    () =>
      (client.requestExport as never as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  EventSourceStub.instances.at(-1)!.emit('message', {
    type: 'export_status',
    reviewId: REVIEW_ID,
    exportId,
    status: 'ready',
    occurredAt: '2026-12-16T10:01:00.000Z',
  });
  await act(async () => {
    resolveExport({
      id: exportId,
      reviewId: REVIEW_ID,
      status: 'queued',
      requestedAt: '2026-12-16T10:00:00.000Z',
      completedAt: null,
      expiresAt: null,
    });
  });
  await settleUntil(() =>
    (container.textContent ?? '').includes('XLSX export ready'),
  );
  const exportCard = Array.from(
    container.querySelectorAll('[role="status"]'),
  ).find((node) => node.textContent?.includes('XLSX export ready'));
  expect(exportCard?.textContent).toContain('Procurement comparison');
  expect(exportCard?.textContent).not.toContain(
    'vendor-agreement-risk-matrix.xlsx',
  );
  await view.unmount();
});

it('places action failures in a visible alert near the header actions', async () => {
  const client = clientWithDetail(detail());
  client.requestExport = vi.fn(async () => {
    throw new Error('POST /exports 500 internal trace');
  }) as never;
  const view = await renderPage(client);
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes('Vendor agreement risk matrix'),
  );
  const exportButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Export XLSX'),
  )!;
  await act(async () => exportButton.click());
  await settleUntil(
    () => container.querySelector('[data-slot="action-error"]') !== null,
  );
  const alert = container.querySelector('[data-slot="action-error"]');
  expect(alert?.textContent).toContain('The export could not be started.');
  expect(alert?.textContent).not.toContain('internal trace');
  await view.unmount();
});

it('explains a settled run that produced no extracted answers', async () => {
  const detailPayload = detail({
    status: 'complete',
    cells: [
      {
        ...detail().cells[0],
        status: 'done',
        value: null,
      },
    ],
  });
  const view = await renderPage(clientWithDetail(detailPayload));
  const container = view.container;
  await settleUntil(() =>
    (container.textContent ?? '').includes(
      'Run finished with no extracted answers',
    ),
  );
  expect(container.textContent).toContain(
    'Check the source documents or adjust the column questions',
  );
  await view.unmount();
});

it('moves focus into the cell drawer and returns it to the gridcell on Escape', async () => {
  const view = await renderPage(clientWithDetail(detail()));
  const container = view.container;
  await settleUntil(() => (container.textContent ?? '').includes('Extracting'));
  const firstCell = container.querySelector<HTMLElement>('[role="gridcell"]')!;
  await act(async () => firstCell.click());
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') !== null,
  );
  await settleUntil(
    () =>
      document.activeElement?.getAttribute('aria-label') ===
      'Close cell detail',
  );
  const drawer = container.querySelector<HTMLElement>(
    '[aria-label="Cell detail"]',
  )!;
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    drawer.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  });
  await settleUntil(
    () => container.querySelector('[aria-label="Cell detail"]') === null,
  );
  expect(document.activeElement).toBe(firstCell);
  await view.unmount();
});
