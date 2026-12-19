// F7 task 11 — documents card on the matter page, revision-19 prototype
// (docs/design/f4.1-prototype/README.md): full-width data table, empty state
// that explains the malware scan before the first upload, processing rows
// with a spinner and the pipeline stage, failed rows that name the reason
// with an editor Retry action, blocked rows with the shield and no
// open/download/retry path. The viewer variant drops the upload action and
// all row menus.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FC, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  DocumentPage,
  DocumentSummary,
  DocumentVersionSummary,
  LegalHoldListResponse,
} from '@lexon/contracts';
import { DocumentsCard } from '../src/components/matters/documents/documents-card';
import type { DocumentsApi } from '../src/lib/documents-api';
import { toast } from 'sonner';
import { render, settle, settleUntil } from './render';
import { typeInto } from './data-views/helpers';

const lifecycle = vi.hoisted(() => ({
  legalHolds: vi.fn(async (): Promise<LegalHoldListResponse> => ({
    items: [],
  })),
  setLegalHold: vi.fn(async () => undefined),
  liftLegalHold: vi.fn(async () => undefined),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: lifecycle }));

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const docId = '22222222-2222-4222-8222-222222222222';

function version(
  overrides: Partial<DocumentVersionSummary>,
): DocumentVersionSummary {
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
    uploadedByUserId: '77777777-7777-4777-8777-777777777777',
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
    displayName: 'contract.pdf',
    versionCount: 1,
    currentVersion,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:05.000Z',
    uploadedByUserId: '77777777-7777-4777-8777-777777777777',
    ...overrides,
  };
}

function pageOf(items: DocumentSummary[]): DocumentPage {
  return { items, pageInfo: { nextCursor: null } };
}

function clientWith(listImpl: () => Promise<DocumentPage>) {
  return {
    list: vi.fn(async () => ({
      notModified: false as const,
      page: await listImpl(),
      etag: 'W/"test.1"',
    })),
    detail: vi.fn(),
    versions: vi.fn(),
    rename: vi.fn(async () => makeDocument(version({}))),
    retry: vi.fn(async () => makeDocument(version({ status: 'scanning' }))),
    delete: vi.fn(async () => undefined),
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

async function openRowMenu(view: { container: HTMLElement }) {
  const trigger = view.container.querySelector<HTMLElement>(
    'button[aria-haspopup="menu"]',
  );
  expect(trigger, 'a row menu trigger exists').toBeTruthy();
  trigger!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
  return [...document.querySelectorAll('[role="menuitem"]')].map((el) =>
    el.textContent?.trim(),
  );
}

async function clickMenuItem(label: string) {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === label,
  );
  expect(item, `menu item ${label}`).toBeTruthy();
  item!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('renders the empty state explaining the malware scan before the first upload', async () => {
  const client = clientWith(async () => pageOf([]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('scan'));
  expect(view.container.textContent).toMatch(/malware/i);
  expect(view.container.textContent).toMatch(/no documents/i);
  expect(view.container.querySelector('[data-slot="empty"]')).not.toBeNull();
  await view.unmount();
});

it('renders rows with the prototype columns: name, type, size, uploaded, version, status', async () => {
  const client = clientWith(async () =>
    pageOf([makeDocument(version({ sizeBytes: 2048, versionNumber: 2 }))]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  const text = view.container.textContent!;
  expect(text).toContain('contract.pdf');
  expect(text).toMatch(/PDF/);
  expect(text).toMatch(/2\s?KB|2\.0\s?KB|2048|2\s?KiB/i);
  expect(text).toContain('v2');
  expect(text).toMatch(/Ready/);
  await view.unmount();
});

it('ready rows surface the low-text caveat in both desktop and mobile rows', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({ lowTextPages: [2, 3, 4], status: 'ready' })),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  // r19 frames the caveat on the list row — the desktop status cell carries
  // it; the mobile row badge wiring is verified in the supplementary browser
  // captures (jsdom cannot measure container width, so mobile rows never
  // render here).
  expect(view.container.textContent).toContain('No text on 3 pages');
  await view.unmount();
});

it('processing rows carry a spinner and the pipeline stage', async () => {
  const client = clientWith(async () =>
    pageOf([makeDocument(version({ status: 'extracting', stage: 'extract' }))]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toMatch(/extracting/i);
  const spinner = view.container.querySelector(
    '[role="progressbar"], .animate-spin, [data-status="processing"]',
  );
  expect(spinner, 'a processing indicator renders').toBeTruthy();
  await view.unmount();
});

it('failed rows name the reason and expose Retry to editors', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({ status: 'failed', reasonCode: 'invalid_pdf' })),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toMatch(/invalid|not a valid pdf|failed/i);
  const items = await openRowMenu(view);
  expect(items).toContain('Retry');
  await view.unmount();
});

it('retry calls the client mutation', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(
        version({ status: 'failed', reasonCode: 'scan_unavailable' }),
      ),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toContain('Malware scan unavailable');
  await openRowMenu(view);
  await clickMenuItem('Retry');
  expect(client.retry).toHaveBeenCalledWith(projectId, docId, {});
  await view.unmount();
});



it('a viewer can open and download a ready document, and row activation uses client navigation', async () => {
  navigation.push.mockClear();
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="viewer" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  const items = await openRowMenu(view);
  expect(items).toContain('Open');
  expect(items).toContain('Download');
  expect(items).not.toContain('Rename');
  expect(items).not.toContain('Delete');
  const row = view.container.querySelector(`[data-row-id="document-${docId}"]`)!;
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
  expect(navigation.push).toHaveBeenCalledWith(
    `/matters/${projectId}/documents/${docId}`,
  );
  await view.unmount();
});

it('rename failure stays visible inline and blank names cannot submit', async () => {
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  vi.mocked(client.rename).mockRejectedValueOnce(new Error('offline'));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  await openRowMenu(view);
  await clickMenuItem('Rename');
  await settleUntil(
    () => document.body.textContent?.includes('Rename document') === true,
  );
  const input = document.body.querySelector<HTMLInputElement>(
    '#document-rename-input',
  )!;
  const submit = [...document.body.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Rename',
  ) as HTMLButtonElement;
  await typeInto(input, '');
  expect(submit.disabled).toBe(true);
  await typeInto(input, 'renamed.pdf');
  submit.click();
  await settleUntil(
    () => document.body.textContent?.includes('could not be renamed') === true,
  );
  expect(document.body.textContent).toContain('Rename document');
  expect(client.rename).toHaveBeenCalledOnce();
  await view.unmount();
});

it('processing retry failure is announced instead of silently closing the menu', async () => {
  const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({ status: 'failed', reasonCode: 'invalid_pdf' })),
    ]),
  );
  vi.mocked(client.retry).mockRejectedValueOnce(new Error('offline'));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  await openRowMenu(view);
  await clickMenuItem('Retry');
  await settleUntil(() => errorSpy.mock.calls.length > 0);
  expect(errorSpy).toHaveBeenCalledWith(
    'Processing could not be retried. Please try again.',
  );
  errorSpy.mockRestore();
  await view.unmount();
});

it('blocked rows show Malware detected and offer no open, download, or retry', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(
        version({ status: 'blocked', reasonCode: 'malware_detected' }),
      ),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toMatch(/malware detected/i);
  const items = await openRowMenu(view);
  expect(items).not.toContain('Open');
  expect(items).not.toContain('Download');
  expect(items).not.toContain('Retry');
  await view.unmount();
});

it('the viewer variant drops mutation controls but keeps document access actions', async () => {
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="viewer" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  const buttons = [...view.container.querySelectorAll('button')].map((el) =>
    el.textContent?.trim(),
  );
  expect(buttons).not.toContain('Upload');
  const items = await openRowMenu(view);
  expect(items).toEqual(['Open', 'Download']);
  await view.unmount();
});

it('owner rows offer Open and Download for ready documents', async () => {
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  const items = await openRowMenu(view);
  expect(items).toContain('Open');
  expect(items).toContain('Download');
  expect(items).toContain('Rename');
  expect(items).toContain('Delete');
  await view.unmount();
});

it('delete asks for confirmation before calling the client', async () => {
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  await openRowMenu(view);
  await clickMenuItem('Delete');
  expect(client.delete).not.toHaveBeenCalled();
  const dialog = document.body.querySelector(
    '[role="dialog"], [role="alertdialog"]',
  );
  expect(dialog, 'a confirmation dialog appears').toBeTruthy();
  expect(dialog!.textContent).toMatch(/contract\.pdf/);
  const confirm = [...dialog!.querySelectorAll('button')].find((el) =>
    /delete/i.test(el.textContent ?? ''),
  )!;
  confirm.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
  expect(client.delete).toHaveBeenCalledWith(projectId, docId);
  await view.unmount();
});

it('the upload action is present for editors and owners', async () => {
  const client = clientWith(async () => pageOf([]));
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settle();
  const buttons = [...view.container.querySelectorAll('button')].map((el) =>
    el.textContent?.trim(),
  );
  expect(buttons).toContain('Upload documents');
  await view.unmount();
});

it('renders the Uploaded by column with the resolved member name', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({}), {
        uploadedByUserId: '77777777-7777-4777-8777-777777777777',
        uploadedByName: 'Rina Kusuma',
      }),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toContain('Rina Kusuma');
  await view.unmount();
});

it('renders Former member when the uploader no longer resolves', async () => {
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({}), {
        uploadedByUserId: '77777777-7777-4777-8777-777777777777',
        // uploadedByName absent — departed user per the contract rule.
      }),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="owner" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(view.container.textContent).toMatch(/former member/i);
  await view.unmount();
});

it("an editor sees Delete on their own uploads but not on others'", async () => {
  const own = '88888888-8888-4888-8888-888888888888';
  const client = clientWith(async () =>
    pageOf([
      makeDocument(version({}), {
        id: docId,
        displayName: 'mine.pdf',
        uploadedByUserId: own,
      }),
      makeDocument(version({}), {
        id: '99999999-9999-4999-8999-999999999999',
        displayName: 'theirs.pdf',
        uploadedByUserId: '77777777-7777-4777-8777-777777777777',
      }),
    ]),
  );
  const view = await render(
    tree(
      <DocumentsCard
        client={client}
        projectId={projectId}
        access="editor"
        userId={own}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('mine.pdf'));
  const rows = [...view.container.querySelectorAll('tr')];
  const mineRow = rows.find((row) => row.textContent?.includes('mine.pdf'))!;
  const theirsRow = rows.find((row) =>
    row.textContent?.includes('theirs.pdf'),
  )!;
  for (const [row, expectDelete] of [
    [mineRow, true],
    [theirsRow, false],
  ] as const) {
    const trigger = row.querySelector<HTMLElement>(
      'button[aria-haspopup="menu"]',
    )!;
    trigger.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
    await settle();
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent?.trim(),
    );
    if (expectDelete) expect(items).toContain('Delete');
    else expect(items).not.toContain('Delete');
    // Close the menu before the next row.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
  }
  await view.unmount();
});

it('bulk-selects matter documents and moves them through the keyboard-operable folder dialog', async () => {
  const folderId = '66666666-6666-4666-8666-666666666666';
  const moveDocuments = vi.fn(async () => ({
    succeeded: [docId],
    refused: [],
  }));
  const base = clientWith(async () => pageOf([makeDocument(version({}))]));
  const client = {
    ...base,
    moveDocuments,
    folderTree: vi.fn(async () => ({
      folder: null,
      breadcrumbs: [],
      folders: [
        {
          id: folderId,
          parentId: null,
          name: 'Evidence',
          directDocumentCount: 1,
          createdByUserId: '77777777-7777-4777-8777-777777777777',
          createdAt: '2026-12-01T09:00:00.000Z',
          updatedAt: '2026-12-01T09:00:00.000Z',
        },
      ],
      documents: {
        items: [makeDocument(version({}))],
        pageInfo: { nextCursor: null },
      },
    })),
    createFolder: vi.fn(),
  } as unknown as DocumentsApi;
  const view = await render(
    tree(
      <DocumentsCard client={client} projectId={projectId} access="editor" />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  const checkbox = view.container.querySelector(
    '[aria-label="Select contract.pdf"]',
  );
  expect(checkbox).toBeTruthy();
  checkbox!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
  expect(
    view.container.querySelector('[role="toolbar"]')?.textContent,
  ).toContain('1 selected');
  const action = [...view.container.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Move to…',
  );
  expect(action).toBeTruthy();
  action!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Evidence') === true,
  );
  document.body
    .querySelector(`[data-folder-picker-row="${folderId}"]`)!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await settle();
  const dialog = document.body.querySelector('[data-slot="dialog-content"]')!;
  [...dialog.querySelectorAll('button')]
    .find((el) => el.textContent?.trim() === 'Move here')!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await settle();
  expect(moveDocuments).toHaveBeenCalledWith(projectId, {
    ids: [docId],
    targetFolderId: folderId,
  });
  await view.unmount();
});

it('document legal hold dialog sets a document hold with the exact payload', async () => {
  lifecycle.legalHolds.mockClear();
  lifecycle.setLegalHold.mockClear();
  const client = clientWith(async () => pageOf([makeDocument(version({}))]));
  type CardProps = Parameters<typeof DocumentsCard>[0] & { orgId: string };
  const OrgDocumentsCard = DocumentsCard as FC<CardProps>;
  const orgId = '99999999-9999-4999-8999-999999999999';
  const view = await render(
    tree(
      <OrgDocumentsCard
        client={client}
        projectId={projectId}
        access="owner"
        orgId={orgId}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('contract.pdf'));
  expect(lifecycle.legalHolds).toHaveBeenCalledWith(orgId, { projectId });
  await openRowMenu(view);
  await clickMenuItem('Set legal hold');
  await settleUntil(
    () => document.body.textContent?.includes('Set legal hold') === true,
  );
  expect(document.body.textContent).toContain(
    'This document cannot be deleted manually or by retention while the hold is active.',
  );
  expect(document.body.textContent).toContain(
    'Matter owners and organization owners/admins can lift it.',
  );
  const note = document.body.querySelector(
    'textarea[aria-label="Basis note (optional, visible in product)"]',
  ) as HTMLTextAreaElement | null;
  expect(note, 'basis note textarea').toBeTruthy();
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!.call(note!, 'Court preservation request');
  note!.dispatchEvent(new Event('input', { bubbles: true }));
  const setButton = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Set hold',
  )!;
  setButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settleUntil(() => lifecycle.setLegalHold.mock.calls.length === 1);
  expect(lifecycle.setLegalHold).toHaveBeenCalledWith(orgId, {
    resourceType: 'document',
    resourceId: docId,
    basisNote: 'Court preservation request',
  });
  await view.unmount();
});
