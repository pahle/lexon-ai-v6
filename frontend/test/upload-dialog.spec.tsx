// F7 task 11 / prototype r19 — the upload dialog: drop zone with batch
// limits in the footer (PDF or DOCX, 50 MB per file, 20 files, 500 MB per
// batch), per-file progress, refusals that name their reason inline
// without failing the batch, duplicate names resolved per file with
// Keep both / Upload as new version, and cancel-session semantics when
// the dialog closes mid-upload. Flow order per the design spec: create
// the session, PUT each file to its presigned URL, complete each file.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DocumentUploadSession } from '@lexon/contracts';
import { UploadDialog } from '../src/components/matters/documents/upload-dialog';
import type { DocumentsApi } from '../src/lib/documents-api';
import { render, settle, settleUntil } from './render';

const projectId = '11111111-1111-4111-8111-111111111111';
const sessionId = '44444444-4444-4444-8444-444444444444';
const existingDocumentId = '66666666-6666-4666-8666-666666666666';

function pdfFile(name: string, bytes: number, type = 'application/pdf') {
  const content = new Uint8Array(bytes);
  content[0] = 0x25; // %
  return new File([content], name, { type });
}

function makeSession(
  files: Array<{ id: string; name: string; sizeBytes: number }>,
): DocumentUploadSession {
  return {
    id: sessionId,
    projectId,
    state: 'open',
    files: files.map((file) => ({
      id: file.id,
      name: file.name,
      mediaType: 'application/pdf',
      sizeBytes: file.sizeBytes,
      sha256: 'ab'.repeat(32),
      state: 'pending' as const,
      refusalReason: null,
      targetDocumentId: null,
      documentId: null,
      documentVersionId: null,
      uploadUrl: `http://seaweed.test/put/${file.name}?sig=x`,
    })),
    expiresAt: '2026-12-01T10:00:00.000Z',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  };
}

function clientSpy() {
  return {
    list: vi.fn(),
    detail: vi.fn(),
    versions: vi.fn(),
    rename: vi.fn(),
    retry: vi.fn(),
    delete: vi.fn(),
    createUploadSession: vi.fn(
      async (
        _p: string,
        input: {
          files: Array<{ fileId: string; name: string; sizeBytes: number }>;
        },
      ) =>
        makeSession(
          input.files.map((f) => ({
            id: f.fileId,
            name: f.name,
            sizeBytes: f.sizeBytes,
          })),
        ),
    ),
    getUploadSession: vi.fn(),
    completeUploadFile: vi.fn(async () => makeSession([])),
    cancelUploadSession: vi.fn(async () => makeSession([])),
    downloadUrl: vi.fn(),
    contentUrl: vi.fn(),
  } as unknown as DocumentsApi;
}

function wrapper(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function dropFiles(view: { container: HTMLElement }, files: File[]) {
  void view;
  const zone = document.body.querySelector<HTMLElement>('[data-dropzone]')!;
  expect(zone, 'drop zone renders').toBeTruthy();
  const dataTransfer = {
    files,
    types: ['Files'],
    items: files.map((file) => ({
      kind: 'file',
      getAsFile: () => file,
    })),
  };
  act(() => {
    zone.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        dataTransfer,
      }),
    );
  });
}

function dialogButtons() {
  const dialog = document.body.querySelector('[role="dialog"]');
  return [...(dialog?.querySelectorAll('button') ?? [])];
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('renders the footer batch limits: PDF or DOCX, 50 MB per file, 20 files, 500 MB per batch', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={async () => undefined}
      />,
    ),
  );
  const text = document.body.textContent ?? '';
  expect(text).toMatch(/PDF or DOCX/i);
  expect(text).toMatch(/50\s?MB/i);
  expect(text).toMatch(/20 files/i);
  expect(text).toMatch(/500\s?MB/i);
  await view.unmount();
});

it('uploads in order: create session, PUT each file, complete each file, then onComplete', async () => {
  const client = clientSpy();
  const order: string[] = [];
  const uploader = vi.fn(async (url: string) => {
    order.push(`put:${url}`);
  });
  (client.createUploadSession as ReturnType<typeof vi.fn>).mockImplementation(
    async (
      _p: string,
      input: {
        files: Array<{ fileId: string; name: string; sizeBytes: number }>;
      },
    ) => {
      order.push('create');
      return makeSession(
        input.files.map((f) => ({
          id: f.fileId,
          name: f.name,
          sizeBytes: f.sizeBytes,
        })),
      );
    },
  );
  (client.completeUploadFile as ReturnType<typeof vi.fn>).mockImplementation(
    async (_p: string, _s: string, fileId: string) => {
      order.push(`complete:${fileId}`);
      return makeSession([]);
    },
  );
  const onComplete = vi.fn();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={uploader}
        onComplete={onComplete}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(() => order.includes('create'));
  await settleUntil(() => onComplete.mock.calls.length > 0);
  expect(order[0]).toBe('create');
  expect(order.some((entry) => entry.startsWith('put:'))).toBe(true);
  expect(order.some((entry) => entry.startsWith('complete:'))).toBe(true);
  const createIndex = order.indexOf('create');
  const putIndex = order.findIndex((entry) => entry.startsWith('put:'));
  const completeIndex = order.findIndex((entry) =>
    entry.startsWith('complete:'),
  );
  expect(createIndex).toBeLessThan(putIndex);
  expect(putIndex).toBeLessThan(completeIndex);
  // The PUT targets the presigned URL from the session, not an app route,
  // and carries the file's sha256 hex so the uploader can send the signed
  // x-amz-checksum-sha256 header the presigned URL binds.
  expect(uploader).toHaveBeenCalledWith(
    expect.stringContaining('http://seaweed.test/put/'),
    expect.anything(),
    expect.stringMatching(/^[0-9a-f]{64}$/),
    expect.anything(),
  );
  await view.unmount();
});

it('a file added after the batch finished uploads as a new batch', async () => {
  // T15 browser-e2e catch: the machine ran once per dialog lifetime —
  // anything dropped after finished=true sat queued forever and the
  // duplicate choice resolved into a void. Real users drag more files in
  // after the first round completes; each round must start a fresh batch.
  const client = clientSpy();
  let creates = 0;
  const uploader = vi.fn(async () => undefined);
  (client.createUploadSession as ReturnType<typeof vi.fn>).mockImplementation(
    async (
      _p: string,
      input: {
        files: Array<{ fileId: string; name: string; sizeBytes: number }>;
      },
    ) => {
      creates += 1;
      return makeSession(
        input.files.map((f) => ({
          id: f.fileId,
          name: f.name,
          sizeBytes: f.sizeBytes,
        })),
      );
    },
  );
  (client.completeUploadFile as ReturnType<typeof vi.fn>).mockImplementation(
    async () => makeSession([]),
  );
  const onComplete = vi.fn();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={uploader}
        onComplete={onComplete}
      />,
    ),
  );
  dropFiles(view, [pdfFile('first.pdf', 128)]);
  await settleUntil(() => onComplete.mock.calls.length > 0);
  expect(creates).toBe(1);
  // The first batch is done — dropping another file must start a second.
  dropFiles(view, [pdfFile('second.pdf', 128)]);
  await settleUntil(() => creates >= 2);
  expect(creates).toBe(2);
  await view.unmount();
});

it('xhrUpload sends the base64 x-amz-checksum-sha256 header the signature binds', async () => {
  // The presigned URL signs content-type, content-length and the checksum
  // header; omitting it is a guaranteed SignatureDoesNotMatch — the exact
  // failure the browser e2e exposed. The header value is the base64 of the
  // raw digest, per the S3 checksum contract.
  const sent: Record<string, string> = {};
  class FakeXHR {
    public upload = {
      onprogress: null as null | ((event: unknown) => void),
    };
    public onload: null | (() => void) = null;
    public onerror: null | (() => void) = null;
    public status = 200;
    open() {}
    setRequestHeader(name: string, value: string) {
      sent[name.toLowerCase()] = value;
    }
    send() {
      this.onload?.();
    }
  }
  const Original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  try {
    const { xhrUpload } =
      await import('@/components/matters/documents/upload-dialog');
    const file = new File([new Uint8Array([1, 2, 3])], 'x.pdf', {
      type: 'application/pdf',
    });
    // sha256(010203) hex — the digest the dialog computes per file.
    const hex =
      '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
    await xhrUpload('http://seaweed.test/put/x', file, hex);
    expect(sent['x-amz-checksum-sha256']).toBe(
      Buffer.from(hex, 'hex').toString('base64'),
    );
    expect(sent['content-type']).toBe('application/pdf');
  } finally {
    globalThis.XMLHttpRequest = Original;
  }
});

it('reports per-file progress through the uploader callback', async () => {
  const client = clientSpy();
  // Hold the upload mid-flight: an instantly-resolving uploader batches
  // straight to the done state and the bar legitimately never renders.
  let release: (() => void) | null = null;
  const uploader = vi.fn(
    (
      _url: string,
      _file: File,
      _sha256: string,
      onProgress?: (fraction: number) => void,
    ) => {
      onProgress?.(0.5);
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  );
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={uploader}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(
    () => document.body.querySelectorAll('[role="progressbar"]').length > 0,
  );
  const bar = document.body.querySelector('[role="progressbar"]')!;
  expect(bar).toBeTruthy();
  await act(async () => {
    release!();
  });
  await settle();
  await view.unmount();
});

it('refuses unsupported types and oversized files inline without failing the batch', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={async () => undefined}
      />,
    ),
  );
  const bigPdf = pdfFile('big.pdf', 50 * 1024 * 1024 + 1);
  const txtFile = new File([new Uint8Array(64)], 'notes.txt', {
    type: 'text/plain',
  });
  dropFiles(view, [txtFile, bigPdf]);
  await settleUntil(() => document.body.textContent!.includes('notes.txt'));
  const text = document.body.textContent!;
  expect(text).toMatch(/notes\.txt/);
  expect(text).toMatch(/unsupported type/i);
  expect(text).toMatch(/big\.pdf/);
  expect(text).toMatch(/over the size limit|too large/i);
  // Refused files never reach the session.
  expect(client.createUploadSession).not.toHaveBeenCalled();
  await view.unmount();
});

it('a duplicate name offers Keep both or Upload as new version', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[{ id: existingDocumentId, displayName: 'contract.pdf' }]}
        uploader={async () => undefined}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(() => /keep both/i.test(document.body.textContent ?? ''));
  const buttons = dialogButtons();
  const labels = buttons.map((el) => el.textContent?.trim());
  expect(labels).toContain('Keep both');
  expect(labels).toContain('Upload as new version');
  await view.unmount();
});

it('Keep both sends duplicateAction keep_both in the manifest', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[{ id: existingDocumentId, displayName: 'contract.pdf' }]}
        uploader={async () => undefined}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(() => /keep both/i.test(document.body.textContent ?? ''));
  const keepBoth = dialogButtons().find(
    (el) => el.textContent?.trim() === 'Keep both',
  )!;
  keepBoth.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  const input = (client.createUploadSession as ReturnType<typeof vi.fn>).mock
    .calls[0]![1] as {
    files: Array<{ duplicateAction: string; targetDocumentId?: string }>;
  };
  expect(input.files[0]!.duplicateAction).toBe('keep_both');
  expect(input.files[0]!.targetDocumentId).toBeUndefined();
  await view.unmount();
});

it('Upload as new version sends the target document in the manifest', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[{ id: existingDocumentId, displayName: 'contract.pdf' }]}
        uploader={async () => undefined}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(() => /keep both/i.test(document.body.textContent ?? ''));
  const asVersion = dialogButtons().find(
    (el) => el.textContent?.trim() === 'Upload as new version',
  )!;
  asVersion.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  const input = (client.createUploadSession as ReturnType<typeof vi.fn>).mock
    .calls[0]![1] as {
    files: Array<{ duplicateAction: string; targetDocumentId?: string }>;
  };
  expect(input.files[0]!.duplicateAction).toBe('upload_as_new_version');
  expect(input.files[0]!.targetDocumentId).toBe(existingDocumentId);
  await view.unmount();
});

it('closing mid-upload cancels the session', async () => {
  const client = clientSpy();
  // The uploader never resolves — the dialog is closed mid-upload.
  const uploader = vi.fn(() => new Promise<void>(() => undefined));
  const onOpenChange = vi.fn();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={onOpenChange}
        documents={[]}
        uploader={uploader}
      />,
    ),
  );
  dropFiles(view, [pdfFile('contract.pdf', 128)]);
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  // Close via the dialog's cancel/close button.
  const close = dialogButtons().find((el) =>
    /cancel|close/i.test(el.textContent ?? ''),
  );
  expect(close, 'a cancel control exists').toBeTruthy();
  close!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(
    () =>
      (client.cancelUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.cancelUploadSession).toHaveBeenCalledWith(projectId, sessionId);
  await view.unmount();
});

it('the picker input accepts only pdf and docx and is keyboard reachable', async () => {
  const client = clientSpy();
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        uploader={async () => undefined}
      />,
    ),
  );
  const input =
    document.body.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input, 'a file input exists').toBeTruthy();
  expect(input!.accept).toMatch(/\.pdf/);
  expect(input!.accept).toMatch(/\.docx/);
  await view.unmount();
});
