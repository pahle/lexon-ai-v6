import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocxEditorShell } from '../src/modules/docx-editor/editor-shell';
import type {
  EditorApi,
  EditorOpenWire,
  EditorVersionSaveWire,
} from '../src/modules/docx-editor/types';
import { render, settleUntil } from './render';

const vendor = vi.hoisted(() => ({
  rootProps: null as null | Record<string, unknown>,
  editor: {
    save: vi.fn(async () => new Uint8Array([7, 7, 7])),
    load: vi.fn(),
  },
  review: {
    ready: true,
    items: [],
    activeKey: null,
    accept: vi.fn(),
    reject: vi.fn(),
    resolve: vi.fn(),
    reopen: vi.fn(),
    reply: vi.fn(),
    remove: vi.fn(),
    comment: vi.fn(),
    lastRefusal: null,
  },
}));

vi.mock('@docx-editor.dev/react', () => ({
  DocxEditor: {
    Root: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
      vendor.rootProps = props;
      return <div data-testid="docx-vendor-root">{props.children}</div>;
    },
    Viewport: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="docx-vendor-viewport">{children}</div>
    ),
    Content: () => <div data-testid="docx-vendor-content" />,
  },
}));

vi.mock('@docx-editor.dev/pro/react', () => ({
  reviewModule: () => ({ name: 'review' }),
  useReview: () => vendor.review,
}));

function openWire(overrides: Partial<EditorOpenWire> = {}): EditorOpenWire {
  return {
    documentId: '22222222-2222-4222-8222-222222222222',
    currentVersionId: '33333333-3333-4333-8333-333333333333',
    access: 'editor',
    lock: null,
    draft: null,
    ...overrides,
  };
}

function client(overrides: Partial<EditorApi> = {}): EditorApi {
  return {
    openEditor: vi.fn(async () => openWire()),
    downloadDraftBytes: vi.fn(async () => new Uint8Array([5])),
    fetchBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
    contentUrl: vi.fn(() => '/api/content/docx'),
    saveDraft: vi.fn(async () => ({ ok: true })),
    saveVersion: vi.fn(async (): Promise<EditorVersionSaveWire> => ({
      versionId: '44444444-4444-4444-8444-444444444444',
      versionNumber: 8,
      createdAt: '2026-12-16T00:00:00.000Z',
    })),
    acquireLock: vi.fn(async () => ({
      leaseToken: '55555555-5555-4555-8555-555555555555',
      holderUserId: 'user',
      acquiredAt: '',
      heartbeatAt: '',
      expiresAt: '',
    })),
    heartbeatLock: vi.fn(),
    releaseLock: vi.fn(async () => ({})),
    exportUrl: vi.fn(() => '/api/export'),
    ...overrides,
  };
}

beforeEach(() => {
  vendor.rootProps = null;
  vi.clearAllMocks();
});

describe('DocxEditorShell', () => {
  it('loads canonical bytes and mounts EigenPal in explicit read-only mode first', async () => {
    const api = client();
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    expect(api.fetchBytes).toHaveBeenCalledWith('/api/content/docx');
    expect(vendor.rootProps?.mode).toBe('view');
    expect([...(vendor.rootProps?.document as Uint8Array)]).toEqual([1, 2, 3]);
    expect(vendor.rootProps?.author).toBe('Andi Wijaya');
    expect(api.acquireLock).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('loads an existing draft instead of the canonical version', async () => {
    const api = client({
      openEditor: vi.fn(async () =>
        openWire({
          draft: {
            documentId: '22222222-2222-4222-8222-222222222222',
            baseVersionId: '33333333-3333-4333-8333-333333333333',
            sha256: 'a'.repeat(64),
            sizeBytes: 1,
            updatedAt: '',
          },
        }),
      ),
    });
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    expect(api.downloadDraftBytes).toHaveBeenCalled();
    expect([...(vendor.rootProps?.document as Uint8Array)]).toEqual([5]);
    await view.unmount();
  });

  it('acquires a lease only when entering edit mode and releases it on unmount', async () => {
    const api = client();
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    const editing = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Editing',
    )!;
    await act(async () => {
      editing.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() => vendor.rootProps?.mode === 'edit');
    expect(api.acquireLock).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(api.releaseLock).toHaveBeenCalledWith(
      '55555555-5555-4555-8555-555555555555',
    );
  });

  it('keeps edit controls disabled for viewers and another holder', async () => {
    const api = client({
      openEditor: vi.fn(async () =>
        openWire({
          access: 'viewer',
          lock: {
            holderUserId: 'other-user',
            acquiredAt: '',
            heartbeatAt: '',
            expiresAt: '',
          },
        }),
      ),
    });
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Viewer"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    const editing = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Editing',
    )!;
    expect(editing.hasAttribute('disabled')).toBe(true);
    expect(view.container.textContent).toContain('Read only');
    await view.unmount();
    expect(api.acquireLock).not.toHaveBeenCalled();
  });
  it('exposes DOCX and PDF export actions through the backend export URLs', async () => {
    const api = client();
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    const links = [...view.container.querySelectorAll('a')].map((link) => ({
      text: link.textContent,
      href: link.getAttribute('href'),
    }));
    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: expect.stringContaining('DOCX'),
          href: '/api/export',
        }),
        expect.objectContaining({
          text: expect.stringContaining('PDF'),
          href: '/api/export',
        }),
      ]),
    );
    expect(api.exportUrl).toHaveBeenCalledWith('docx');
    expect(api.exportUrl).toHaveBeenCalledWith('pdf');
    await view.unmount();
  });
});
