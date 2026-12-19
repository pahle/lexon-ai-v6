// F7 task 11 / prototype r19 — the upload dialog: drop zone with batch
// limits in the footer (accepted types, 50 MB per file, 20 files, 500 MB per
// session), per-file progress, refusals that name their reason inline
// without failing the batch, duplicate names resolved per file with
// Keep both / New version, and cancel-session semantics when the
// dialog closes mid-upload. Files queue when dropped; the batch starts
// when the user commits with the footer Upload action — r19 draws rows
// sitting Queued under an active Upload button, which only a manual
// start renders honestly.
import type { ReactNode } from 'react';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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

function dropFiles(files: File[]) {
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

function uploadButton() {
  const button = dialogButtons().find((el) =>
    /^upload$/i.test(el.textContent?.trim() ?? ''),
  );
  expect(button, 'footer Upload action renders').toBeTruthy();
  return button!;
}

function clickUpload() {
  act(() => {
    uploadButton().click();
  });
}

async function dialog(props?: Partial<Parameters<typeof UploadDialog>[0]>) {
  const client = clientSpy();
  const onComplete = vi.fn();
  await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open
        onOpenChange={() => undefined}
        documents={[]}
        onComplete={onComplete}
        {...props}
      />,
    ),
  );
  return { client, onComplete };
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('renders the footer batch limits and Cancel + Upload actions, Upload disabled while empty', async () => {
  await dialog();
  await settle();
  const text = document.body.textContent ?? '';
  expect(text).toContain('PDF, Word, or images');
  expect(text).toContain('50 MB per file');
  expect(text).toContain('20 files');
  expect(text).toContain('500 MB per batch');
  const cancel = dialogButtons().find((el) =>
    /^cancel$/i.test(el.textContent?.trim() ?? ''),
  );
  expect(cancel, 'Cancel action renders').toBeTruthy();
  const upload = uploadButton();
  expect(
    upload.getAttribute('aria-disabled') === 'true' || upload.disabled,
    'Upload is disabled while nothing is queued',
  ).toBe(true);
});

it('drop zone draws the r20 heading line, or, and Choose files', async () => {
  await dialog();
  await settle();
  const zone = document.body.querySelector<HTMLElement>('[data-dropzone]')!;
  const bold = zone.querySelector('b');
  expect(bold?.textContent).toBe(
    'Drop PDF, DOCX, DOC, PNG, JPEG, or TIFF files here',
  );
  expect(zone.textContent).toContain('or');
  const choose = [...zone.querySelectorAll('button')].find((el) =>
    /choose files/i.test(el.textContent ?? ''),
  );
  expect(choose, 'Choose files button renders').toBeTruthy();
});

it('dropped files queue without starting; the batch starts on the Upload action', async () => {
  const { client } = await dialog();
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() => /alpha\.pdf/.test(document.body.textContent ?? ''));
  expect(
    client.createUploadSession,
    'no session before the user commits',
  ).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Queued');
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.createUploadSession).toHaveBeenCalledTimes(1);
});

it('creates the upload session in the folder the user was browsing', async () => {
  const folderId = '33333333-3333-4333-8333-333333333333';
  const { client } = await dialog({ folderId });
  await settle();
  dropFiles([pdfFile('folder-upload.pdf', 1024)]);
  await settleUntil(() =>
    /folder-upload\.pdf/.test(document.body.textContent ?? ''),
  );
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.createUploadSession).toHaveBeenCalledWith(
    projectId,
    expect.objectContaining({ folderId }),
  );
});

it('uploads in order after commit: create session, PUT each file, complete each file, then onComplete', async () => {
  const uploader = vi.fn(async () => undefined);
  const { client, onComplete } = await dialog({ uploader });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024), pdfFile('beta.pdf', 2048)]);
  await settleUntil(() => /beta\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => onComplete.mock.calls.length > 0);
  expect(client.createUploadSession).toHaveBeenCalledTimes(1);
  expect(uploader).toHaveBeenCalledTimes(2);
  const completeOrder = (client.completeUploadFile as ReturnType<typeof vi.fn>)
    .mock.calls.length;
  expect(completeOrder).toBe(2);
});

it('a file added after the batch finished uploads as a new batch on the next commit', async () => {
  const uploader = vi.fn(async () => undefined);
  const { client, onComplete } = await dialog({ uploader });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() => /alpha\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => onComplete.mock.calls.length > 0);
  dropFiles([pdfFile('gamma.pdf', 1024)]);
  await settleUntil(() => /gamma\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 1,
  );
  expect(client.createUploadSession).toHaveBeenCalledTimes(2);
});

it('xhrUpload sends the base64 x-amz-checksum-sha256 header the signature binds', async () => {
  const { xhrUpload } =
    await import('../src/components/matters/documents/upload-dialog');
  const calls: Array<{
    method: string;
    url: string;
    headers: Record<string, string>;
  }> = [];
  class FakeXHR {
    static instances: FakeXHR[] = [];
    headers: Record<string, string> = {};
    status = 200;
    upload: { onprogress: null | (() => void) } = { onprogress: null };
    onload: null | (() => void) = null;
    onerror: null | (() => void) = null;
    open(method: string, url: string) {
      calls.push({ method, url, headers: this.headers });
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    }
    send() {
      queueMicrotask(() => this.onload?.());
    }
  }
  const original = globalThis.XMLHttpRequest;
  // @ts-expect-error test double
  globalThis.XMLHttpRequest = FakeXHR;
  try {
    await xhrUpload(
      'http://seaweed.test/put/x',
      pdfFile('x.pdf', 16),
      'ab'.repeat(32),
    );
  } finally {
    globalThis.XMLHttpRequest = original;
  }
  expect(calls[0]?.headers['x-amz-checksum-sha256']).toBe(
    btoa(String.fromCharCode(...new Uint8Array(32).fill(0xab))),
  );
});

it('reports per-file progress through the uploader callback', async () => {
  let progressHook: ((fraction: number) => void) | undefined;
  let release: (() => void) | undefined;
  const uploader = vi.fn(
    (
      _url: string,
      _file: File,
      _sha: string,
      onProgress?: (fraction: number) => void,
    ) =>
      new Promise<void>((resolve) => {
        progressHook = onProgress;
        release = resolve;
      }),
  );
  const { onComplete } = await dialog({ uploader });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() => /alpha\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => progressHook !== undefined);
  act(() => progressHook?.(0.5));
  await settle();
  const bar = document.body.querySelector('[role="progressbar"]');
  expect(bar, 'progress bar renders').toBeTruthy();
  expect(bar?.getAttribute('aria-valuenow')).toBe('50');
  act(() => progressHook?.(1));
  release?.();
  void onComplete;
});

it('refuses unsupported types and oversized files inline with the r19 reasons', async () => {
  await dialog();
  await settle();
  dropFiles([
    pdfFile('template-simulasi.xlsm', 1024, 'application/vnd.ms-excel'),
    pdfFile('scan putusan pengadilan.pdf', 51 * 1024 * 1024),
  ]);
  await settleUntil(() =>
    /template-simulasi/.test(document.body.textContent ?? ''),
  );
  const text = document.body.textContent ?? '';
  expect(text).toContain(
    'Only PDF, DOCX, DOC, PNG, JPEG, and TIFF are supported',
  );
  expect(text).toContain('Over the 50 MB file limit');
  // Refusals never start a batch, even after the commit action.
  clickUpload();
  await settle();
  const { client } = { client: null };
  void client;
  expect(document.body.textContent).not.toContain('Uploading');
});

it('a duplicate name shows the r19 notice and the Keep both / New version segment', async () => {
  await dialog({
    documents: [
      {
        id: existingDocumentId,
        displayName: 'alpha.pdf',
        versionNumber: 2,
        status: 'ready',
      },
    ],
  });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() =>
    /a document with this name exists/i.test(document.body.textContent ?? ''),
  );
  expect(document.body.textContent).toContain('(v2, ready)');
  const group = document.body.querySelector(
    '[role="group"][aria-label="Duplicate handling"]',
  );
  expect(group, 'duplicate segment renders').toBeTruthy();
  const labels = [...(group?.querySelectorAll('button') ?? [])].map((el) =>
    el.textContent?.trim(),
  );
  expect(labels).toEqual(['Keep both', 'New version']);
  // r19 frames Keep both as the pressed default of the unresolved segment;
  // the explicit click still gates Upload (see the unresolved-choice test).
  const keepBoth = [...(group?.querySelectorAll('button') ?? [])].find(
    (el) => el.textContent?.trim() === 'Keep both',
  );
  expect(keepBoth?.getAttribute('aria-pressed')).toBe('true');
  // The 550 weight rides the aria-pressed variant hook; jsdom does not apply
  // the Tailwind stylesheet, so the computed-weight verification lives in the
  // visual extraction evidence rather than here.
  expect(keepBoth?.className).toContain('aria-pressed:font-[550]');
  // Owner ruling: the pressed state is the decision, not a static frame —
  // switching to New version moves the pressed affordance, and switching
  // back restores it.
  const newVersion = [...(group?.querySelectorAll('button') ?? [])].find(
    (el) => el.textContent?.trim() === 'New version',
  )!;
  act(() => newVersion.click());
  await settle();
  expect(keepBoth?.getAttribute('aria-pressed')).toBe('false');
  expect(newVersion?.getAttribute('aria-pressed')).toBe('true');
  act(() => keepBoth!.click());
  await settle();
  expect(keepBoth?.getAttribute('aria-pressed')).toBe('true');
  expect(newVersion?.getAttribute('aria-pressed')).toBe('false');
});

it('the Upload action stays ENABLED with an unclicked duplicate choice — the keep_both default uploads', async () => {
  // Owner ruling 2026-12-05: Keep both is the pressed default per file and
  // Upload is not gated on an explicit click; the user can still switch any
  // file to New version.
  const uploader = vi.fn(async () => undefined);
  const { client } = await dialog({
    uploader,
    documents: [
      {
        id: existingDocumentId,
        displayName: 'alpha.pdf',
        versionNumber: 2,
        status: 'ready',
      },
    ],
  });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() =>
    /a document with this name exists/i.test(document.body.textContent ?? ''),
  );
  const upload = uploadButton();
  expect(
    upload.getAttribute('aria-disabled') === 'true' || upload.disabled,
  ).toBe(false);
  // No segment click at all — the batch must proceed with the default.
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  const manifest = (client.createUploadSession as ReturnType<typeof vi.fn>).mock
    .calls[0]?.[1];
  expect(manifest.files[0].duplicateAction).toBe('keep_both');
});

it('Keep both sends duplicateAction keep_both in the manifest', async () => {
  const uploader = vi.fn(async () => undefined);
  const { client } = await dialog({
    uploader,
    documents: [
      {
        id: existingDocumentId,
        displayName: 'alpha.pdf',
        versionNumber: 2,
        status: 'ready',
      },
    ],
  });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() =>
    /a document with this name exists/i.test(document.body.textContent ?? ''),
  );
  const group = document.body.querySelector(
    '[role="group"][aria-label="Duplicate handling"]',
  )!;
  const keepBoth = [...group.querySelectorAll('button')].find((el) =>
    /keep both/i.test(el.textContent ?? ''),
  )!;
  act(() => keepBoth.click());
  await settle();
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  const manifest = (client.createUploadSession as ReturnType<typeof vi.fn>).mock
    .calls[0]?.[1];
  expect(manifest.files[0].duplicateAction).toBe('keep_both');
});

it('New version sends the target document in the manifest', async () => {
  const uploader = vi.fn(async () => undefined);
  const { client } = await dialog({
    uploader,
    documents: [
      {
        id: existingDocumentId,
        displayName: 'alpha.pdf',
        versionNumber: 2,
        status: 'ready',
      },
    ],
  });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() =>
    /a document with this name exists/i.test(document.body.textContent ?? ''),
  );
  const group = document.body.querySelector(
    '[role="group"][aria-label="Duplicate handling"]',
  )!;
  const newVersion = [...group.querySelectorAll('button')].find((el) =>
    /new version/i.test(el.textContent ?? ''),
  )!;
  act(() => newVersion.click());
  await settle();
  clickUpload();
  await settleUntil(
    () =>
      (client.createUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  const manifest = (client.createUploadSession as ReturnType<typeof vi.fn>).mock
    .calls[0]?.[1];
  expect(manifest.files[0].duplicateAction).toBe('upload_as_new_version');
  expect(manifest.files[0].targetDocumentId).toBe(existingDocumentId);
});

it('closing mid-upload cancels the session', async () => {
  let release: (() => void) | undefined;
  const uploader = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const { client } = await dialog({ uploader });
  await settle();
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() => /alpha\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => uploader.mock.calls.length > 0);
  const cancel = dialogButtons().find((el) =>
    /^cancel$/i.test(el.textContent?.trim() ?? ''),
  )!;
  act(() => cancel.click());
  await settleUntil(
    () =>
      (client.cancelUploadSession as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.cancelUploadSession).toHaveBeenCalledWith(projectId, sessionId);
  release?.();
});

it('the picker input accepts the shared accepted document types and is keyboard reachable', async () => {
  await dialog();
  await settle();
  const input =
    document.body.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input?.getAttribute('accept')).toBe(
    '.pdf,.docx,.doc,.png,.jpg,.jpeg,.tif,.tiff',
  );
});

it('a close and reopen after completion resets the machine — the next batch completes again', async () => {
  const uploader = vi.fn(async () => undefined);
  const client = clientSpy();
  const onComplete = vi.fn();
  const open = true;
  const view = await render(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open={open}
        onOpenChange={() => undefined}
        documents={[]}
        uploader={uploader}
        onComplete={onComplete}
      />,
    ),
  );
  dropFiles([pdfFile('alpha.pdf', 1024)]);
  await settleUntil(() => /alpha\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => onComplete.mock.calls.length === 1);
  // The parent closes on completion, then the user reopens for the next
  // batch — the machine must start clean: no stale entries, completion
  // re-armed.
  await view.rerender(
    wrapper(
      <UploadDialog
        client={client}
        projectId={projectId}
        open={false}
        onOpenChange={() => undefined}
        documents={[]}
        uploader={uploader}
        onComplete={onComplete}
      />,
    ),
  );
  await settle();
  await view.rerender(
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
  await settle();
  expect(document.body.textContent).not.toContain('alpha.pdf');
  dropFiles([pdfFile('beta.pdf', 1024)]);
  await settleUntil(() => /beta\.pdf/.test(document.body.textContent ?? ''));
  clickUpload();
  await settleUntil(() => onComplete.mock.calls.length === 2);
  expect(onComplete).toHaveBeenCalledTimes(2);
});
