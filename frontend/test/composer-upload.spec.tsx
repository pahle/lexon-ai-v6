import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type {
  DocumentUploadSession,
  DocumentUploadSessionFile,
} from '@lexon/contracts';
import {
  ComposerUploadButton,
  ComposerUploadChips,
  createMatterComposerUploadApi,
  createPersonalLibraryComposerUploadApi,
  useComposerUploads,
  type ComposerUploadApi,
} from '../src/components/chat/composer-upload';
import type { DocumentsApi } from '../src/lib/documents-api';
import type { LibraryApi } from '../src/lib/library-api';
import { render, settle, settleUntil } from './render';

const projectId = '11111111-1111-4111-8111-111111111111';
const sessionId = '44444444-4444-4444-8444-444444444444';
const documentId = '66666666-6666-4666-8666-666666666666';
const versionId = '77777777-7777-4777-8777-777777777777';

function pdfFile(name = 'Perjanjian Sewa.pdf', bytes = 1024) {
  const content = new Uint8Array(bytes);
  content[0] = 0x25;
  return new File([content], name, { type: 'application/pdf' });
}

function completedFile(input: {
  id: string;
  name: string;
  sizeBytes: number;
  sha256: string;
}): DocumentUploadSessionFile {
  return {
    id: input.id,
    name: input.name,
    mediaType: 'application/pdf',
    sizeBytes: input.sizeBytes,
    sha256: input.sha256,
    state: 'completed',
    refusalReason: null,
    targetDocumentId: null,
    documentId,
    documentVersionId: versionId,
  };
}

function apiSpy() {
  const createUploadSession = vi.fn(
    async (
      input: Parameters<ComposerUploadApi['createUploadSession']>[0],
    ): Promise<DocumentUploadSession> => ({
      id: sessionId,
      projectId,
      folderId: null,
      libraryScope: null,
      libraryKind: null,
      libraryOwnerUserId: null,
      state: 'open',
      files: input.files.map((file) => ({
        id: file.fileId,
        name: file.name,
        mediaType: file.mediaType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        state: 'pending',
        refusalReason: null,
        targetDocumentId: null,
        documentId: null,
        documentVersionId: null,
        uploadUrl: `http://objects.test/${file.fileId}`,
      })),
      expiresAt: '2026-12-19T11:00:00.000Z',
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
    }),
  );
  return {
    createUploadSession,
    completeUploadFile: vi.fn(async (_sessionId: string, fileId: string) =>
      completedFile({
        id: fileId,
        name: 'Perjanjian Sewa.pdf',
        sizeBytes: 1024,
        sha256: 'ab'.repeat(32),
      }),
    ),
    cancelUploadSession: vi.fn(async () => undefined),
  } satisfies ComposerUploadApi;
}

function Harness({
  api,
  uploader,
  readiness,
}: {
  api: ComposerUploadApi;
  uploader?: (
    url: string,
    file: File,
    sha256: string,
    onProgress?: (fraction: number) => void,
  ) => Promise<void>;
  readiness?: (
    file: DocumentUploadSessionFile,
  ) => Promise<'processing' | 'ready' | 'failed'>;
}) {
  const uploads = useComposerUploads(api, {
    ...(uploader ? { uploader } : {}),
    ...(readiness ? { readiness, pollIntervalMs: 1 } : {}),
    sentRetentionMs: 20,
  });
  return (
    <>
      <ComposerUploadButton onFiles={uploads.addFiles} />
      <ComposerUploadChips
        entries={uploads.entries}
        onRemove={uploads.remove}
      />
      <button type="button" data-mark-sent onClick={uploads.markSent}>
        Mark sent
      </button>
      <output data-upload-references>
        {JSON.stringify(uploads.references)}
      </output>
    </>
  );
}

function fileInput(container: HTMLElement) {
  return container.querySelector<HTMLInputElement>('input[type="file"]')!;
}

async function chooseFile(container: HTMLElement, file: File) {
  const input = fileInput(container);
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function references(container: HTMLElement) {
  return JSON.parse(
    container.querySelector('[data-upload-references]')?.textContent ?? '[]',
  ) as unknown[];
}

it('maps matter document detail status through the production upload API readiness probe', async () => {
  const detail = vi.fn(async () => ({
    currentVersion: { status: 'ready' },
  }));
  const client = { detail } as unknown as DocumentsApi;
  const api = createMatterComposerUploadApi(projectId, client);
  const file = completedFile({
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Perjanjian Sewa.pdf',
    sizeBytes: 1024,
    sha256: 'ab'.repeat(32),
  });
  await expect(api.readiness?.(file)).resolves.toBe('ready');
  expect(detail).toHaveBeenCalledWith(projectId, documentId);
});

it('finds personal-library extraction status through the production upload API readiness probe', async () => {
  const searchDocuments = vi.fn(async () => ({
    items: [
      {
        id: documentId,
        currentVersion: { status: 'extracting' },
      },
    ],
    pageInfo: { nextCursor: null },
  }));
  const client = { searchDocuments } as unknown as LibraryApi;
  const api = createPersonalLibraryComposerUploadApi(client);
  const file = completedFile({
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Perjanjian Sewa.pdf',
    sizeBytes: 1024,
    sha256: 'ab'.repeat(32),
  });
  await expect(api.readiness?.(file)).resolves.toBe('processing');
  expect(searchDocuments).toHaveBeenCalledWith(
    'personal',
    'files',
    expect.objectContaining({ documentId, limit: 1 }),
  );
});

it('stops readiness polling at the bounded wait and keeps the chip as still processing', async () => {
  const api = apiSpy();
  const readiness = vi.fn(async () => 'processing' as const);
  function TimeoutHarness() {
    const uploads = useComposerUploads(api, {
      readiness,
      uploader: vi.fn(async () => undefined),
      pollIntervalMs: 1,
      readinessTimeoutMs: 0,
      sentRetentionMs: 20,
    });
    return (
      <>
        <ComposerUploadButton onFiles={uploads.addFiles} />
        <ComposerUploadChips entries={uploads.entries} onRemove={uploads.remove} />
      </>
    );
  }
  const view = await render(
    <TimeoutHarness />,
  );
  try {
    await chooseFile(view.container, pdfFile());
    await settleUntil(() =>
      view.container.textContent?.includes('Still processing') === true,
    );
    const calls = readiness.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(readiness.mock.calls.length).toBe(calls);
  } finally {
    await view.unmount();
  }
});

it('shows an immediate uploading chip with progress, then exposes a processing upload reference after completion', async () => {
  const api = apiSpy();
  let progress: ((fraction: number) => void) | undefined;
  let releaseUpload: (() => void) | undefined;
  const uploader = vi.fn(
    (
      _url: string,
      _file: File,
      _sha256: string,
      onProgress?: (fraction: number) => void,
    ) => {
      progress = onProgress;
      return new Promise<void>((resolve) => {
        releaseUpload = () => resolve();
      });
    },
  );
  const view = await render(<Harness api={api} uploader={uploader} />);
  try {
    await chooseFile(view.container, pdfFile());
    expect(
      view.container.querySelector('[data-composer-upload]')?.textContent,
    ).toContain('Perjanjian Sewa.pdf');
    expect(
      view.container.querySelector('[data-composer-upload-state]')?.textContent,
    ).toContain('Uploading');

    await settleUntil(() => progress !== undefined);
    await act(async () => progress?.(0.5));
    expect(
      view.container.querySelector('[data-composer-upload-state]')?.textContent,
    ).toContain('50%');

    await act(async () => releaseUpload?.());
    await settleUntil(() =>
      Boolean(
        view.container
          .querySelector('[data-composer-upload-state]')
          ?.textContent?.includes('Processing'),
      ),
    );
    const [reference] = references(view.container) as Array<{
      uploadSessionId: string;
      fileId: string;
      documentId?: string;
      documentVersionId?: string;
      displayName: string;
      state: string;
    }>;
    expect(reference).toMatchObject({
      uploadSessionId: sessionId,
      documentId,
      documentVersionId: versionId,
      displayName: 'Perjanjian Sewa.pdf',
      mediaType: 'application/pdf',
      state: 'processing',
    });
    expect(reference?.fileId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(reference)).not.toContain('objectKey');
  } finally {
    await view.unmount();
  }
});

it('updates a processing chip to ready after the extraction readiness poll', async () => {
  const api = apiSpy();
  let releaseFirstPoll: (() => void) | undefined;
  const readiness = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<'processing'>((resolve) => {
          releaseFirstPoll = () => resolve('processing');
        }),
    )
    .mockResolvedValue('ready');
  const view = await render(
    <Harness
      api={api}
      readiness={readiness}
      uploader={vi.fn(async () => undefined)}
    />,
  );
  try {
    await chooseFile(view.container, pdfFile());
    await settleUntil(() =>
      Boolean(
        view.container
          .querySelector('[data-composer-upload-state]')
          ?.textContent?.includes('Processing'),
      ),
    );
    expect(readiness).toHaveBeenCalled();
    await act(async () => releaseFirstPoll?.());
    await settleUntil(() =>
      Boolean(
        view.container
          .querySelector('[data-composer-upload-state]')
          ?.textContent?.includes('Ready'),
      ),
    );
    expect(
      view.container.querySelector('[data-composer-upload]')?.textContent,
    ).toContain('Perjanjian Sewa.pdf');
    const [reference] = references(view.container) as Array<{ state: string }>;
    expect(reference?.state).toBe('ready');
  } finally {
    await view.unmount();
  }
});

it('keeps sent upload chips visible as waiting state without reusing their references', async () => {
  const api = apiSpy();
  const view = await render(
    <Harness api={api} uploader={vi.fn(async () => undefined)} />,
  );
  try {
    await chooseFile(view.container, pdfFile());
    await settleUntil(() =>
      Boolean(
        view.container
          .querySelector('[data-composer-upload-state]')
          ?.textContent?.includes('Processing'),
      ),
    );
    expect(references(view.container)).toHaveLength(1);
    const mark = view.container.querySelector('[data-mark-sent]')!;
    await act(async () => {
      mark.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(
      view.container.querySelector('[data-composer-upload]'),
    ).not.toBeNull();
    expect(references(view.container)).toEqual([]);
    await settleUntil(
      () => view.container.querySelector('[data-composer-upload]') === null,
    );
  } finally {
    await view.unmount();
  }
});

it('clears only sent chips at the end of the waiting window', async () => {
  const api = apiSpy();
  const view = await render(
    <Harness api={api} uploader={vi.fn(async () => undefined)} />,
  );
  try {
    await chooseFile(view.container, pdfFile('first.pdf'));
    await settleUntil(() => references(view.container).length === 1);
    const mark = view.container.querySelector('[data-mark-sent]')!;
    await act(async () => {
      mark.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await chooseFile(view.container, pdfFile('second.pdf'));
    await settleUntil(() =>
      Boolean(
        [...view.container.querySelectorAll('[data-composer-upload]')].some(
          (chip) => chip.textContent?.includes('second.pdf'),
        ),
      ),
    );
    await settleUntil(
      () =>
        ![...view.container.querySelectorAll('[data-composer-upload]')].some(
          (chip) => chip.textContent?.includes('first.pdf'),
        ),
    );
    expect(
      [...view.container.querySelectorAll('[data-composer-upload]')].some(
        (chip) => chip.textContent?.includes('second.pdf'),
      ),
    ).toBe(true);
  } finally {
    await view.unmount();
  }
});

it('refuses an unsupported file inline without creating an upload session', async () => {
  const api = apiSpy();
  const view = await render(
    <Harness api={api} uploader={vi.fn(async () => undefined)} />,
  );
  try {
    await chooseFile(
      view.container,
      new File(['notes'], 'notes.txt', { type: 'text/plain' }),
    );
    await settle();
    const chip = view.container.querySelector('[data-composer-upload]');
    expect(chip?.textContent).toContain('notes.txt');
    expect(chip?.textContent).toContain(
      'Only PDF, DOCX, DOC, PNG, JPEG, and TIFF files are supported',
    );
    expect(api.createUploadSession).not.toHaveBeenCalled();
    expect(references(view.container)).toEqual([]);
  } finally {
    await view.unmount();
  }
});

it('removes a pending upload and cancels its upload session', async () => {
  const api = apiSpy();
  const uploader = vi.fn(() => new Promise<void>(() => undefined));
  const view = await render(<Harness api={api} uploader={uploader} />);
  try {
    await chooseFile(view.container, pdfFile());
    await settleUntil(() =>
      Boolean(view.container.querySelector('[data-composer-upload]')),
    );
    await settleUntil(() => api.createUploadSession.mock.calls.length === 1);
    const remove = view.container.querySelector(
      '[aria-label="Remove upload"]',
    )!;
    await act(async () => {
      remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() => api.cancelUploadSession.mock.calls.length === 1);
    expect(api.cancelUploadSession).toHaveBeenCalledWith(sessionId);
    expect(view.container.querySelector('[data-composer-upload]')).toBeNull();
    expect(references(view.container)).toEqual([]);
  } finally {
    await view.unmount();
  }
});
