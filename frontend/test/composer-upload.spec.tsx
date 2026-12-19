import { act, useEffect, useState } from 'react';
import { expect, it, vi } from 'vitest';
import type {
  DocumentUploadSession,
  DocumentUploadSessionFile,
} from '@lexon/contracts';
import {
  ComposerUploadButton,
  ComposerUploadChips,
  useComposerUploads,
  type ComposerUploadApi,
} from '../src/components/chat/composer-upload';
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
}: {
  api: ComposerUploadApi;
  uploader?: (
    url: string,
    file: File,
    sha256: string,
    onProgress?: (fraction: number) => void,
  ) => Promise<void>;
}) {
  const uploads = useComposerUploads(api, {
    ...(uploader ? { uploader } : {}),
  });
  return (
    <>
      <ComposerUploadButton onFiles={uploads.addFiles} />
      <ComposerUploadChips
        entries={uploads.entries}
        onRemove={uploads.remove}
      />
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
