import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocxEditorShell } from '../src/modules/docx-editor/editor-shell';
import type {
  EditorApi,
  EditorOpenWire,
  EditorVersionSaveWire,
} from '../src/modules/docx-editor/types';
import { render, settle, settleUntil } from './render';

const vendor = vi.hoisted(() => ({
  rootProps: null as null | Record<string, unknown>,
  editor: {
    save: vi.fn(async () => new Uint8Array([7, 7, 7])),
    load: vi.fn(),
    setRevisionDisplayMode: vi.fn(),
    scrollToAnchor: vi.fn(() => true),
    highlightAnchor: vi.fn(() => true),
    retainSelection: vi.fn(() => ({ pin: 'selection' })),
    releaseSelection: vi.fn(),
  },
  addComment: {
    execute: vi.fn(() => {
      vendor.commentDraftHandler?.();
      return true;
    }),
    isActive: false,
    isEnabled: true,
    disabledReason: null,
    value: null,
  },
  commentDraftHandler: null as null | (() => void),
  reviewOptions: [] as unknown[],
  review: {
    ready: true,
    items: [] as unknown[],
    activeKey: null,
    accept: vi.fn(),
    reject: vi.fn(),
    resolve: vi.fn(),
    reopen: vi.fn(),
    reply: vi.fn(),
    setActive: vi.fn(() => true),
    remove: vi.fn(),
    comment: vi.fn(),
    lastRefusal: null,
  },
}));

vi.mock('@docx-editor.dev/react', () => ({
  useDocxEditor: () => vendor.editor,
  useEditorCommand: (target: unknown) =>
    target === 'review.addComment' ? vendor.addComment : null,
  useCommentDraftRequest: (handler: (() => void) | null | undefined) => {
    vendor.commentDraftHandler = handler ?? null;
  },
  DocxEditor: {
    Root: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
      vendor.rootProps = props;
      (props.onReady as ((editor: unknown) => void) | undefined)?.(
        vendor.editor,
      );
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
  useReview: (options: unknown) => {
    vendor.reviewOptions.push(options);
    return vendor.review;
  },
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'dark' }),
}));

function openWire(overrides: Partial<EditorOpenWire> = {}): EditorOpenWire {
  return {
    documentId: '22222222-2222-4222-8222-222222222222',
    documentName: 'contract.docx',
    currentVersionId: '33333333-3333-4333-8333-333333333333',
    currentVersionNumber: 7,
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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
      sha256: 'a'.repeat(64),
      sizeBytes: 3,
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
    forceReleaseLock: vi.fn(async () => ({})),
    exportUrl: vi.fn(() => '/api/export'),
    listEdits: vi.fn(async () => ({ edits: [] })),
    decideEdit: vi.fn(async () => {
      throw new Error('not used');
    }),
    ...overrides,
  };
}

beforeEach(() => {
  vendor.rootProps = null;
  vi.clearAllMocks();
  vendor.review.items = [];
  vendor.reviewOptions = [];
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
    expect(vendor.rootProps?.colorMode).toBe('dark');
    const popups = vendor.rootProps?.popups as Record<string, unknown>;
    expect(popups, 'automatic vendor popups are explicitly owned').toBeTruthy();
    expect(Object.values(popups).every((value) => value === false)).toBe(true);
    expect(api.acquireLock).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('omits the versions navigation action when the host route has no versions surface', async () => {
    const view = await render(
      <DocxEditorShell
        client={client()}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    expect(
      [...view.container.querySelectorAll('button')].some(
        (button) => button.textContent?.trim() === 'Versions',
      ),
    ).toBe(false);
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

  it('reuses the held lease when switching between editing and suggesting', async () => {
    const api = client({
      acquireLock: vi
        .fn()
        .mockResolvedValueOnce({
          leaseToken: '55555555-5555-4555-8555-555555555555',
          holderUserId: 'user',
          acquiredAt: '',
          heartbeatAt: '',
          expiresAt: '',
        })
        .mockRejectedValueOnce(
          Object.assign(new Error('already locked'), { status: 409 }),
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
    const click = async (label: string) => {
      const button = [...view.container.querySelectorAll('button')].find(
        (candidate) => candidate.textContent === label,
      )!;
      await act(async () => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    };
    await click('Editing');
    await settleUntil(() => vendor.rootProps?.mode === 'edit');
    await click('Suggesting');
    await settleUntil(() => vendor.rootProps?.mode === 'suggesting');
    expect(api.acquireLock).toHaveBeenCalledTimes(1);
    await view.unmount();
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
  it('explains viewer read-only access in a status banner', async () => {
    const api = client({
      openEditor: vi.fn(async () => openWire({ access: 'viewer' })),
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
    const banner = [...view.container.querySelectorAll('[role="status"]')].find(
      (element) =>
        element.textContent?.includes('Your matter role allows viewing'),
    );
    expect(banner, 'approved r30 read-only explanation banner').toBeTruthy();
    expect(banner?.textContent).toContain(
      'Editing and suggesting stay unavailable',
    );
    await view.unmount();
  });

  it('lets a matter owner force-release another editor lock', async () => {
    const forceReleaseLock = vi.fn(async () => ({}));
    const api = client({
      openEditor: vi.fn(async () =>
        openWire({
          access: 'owner',
          lock: {
            holderUserId: 'other-user',
            acquiredAt: '',
            heartbeatAt: '',
            expiresAt: '',
          },
        }),
      ),
      forceReleaseLock,
    });
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Owner"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() => vendor.rootProps !== null);
    const banner = [...view.container.querySelectorAll('[role="status"]')].find(
      (element) => element.textContent?.includes('Locked by another editor'),
    );
    expect(
      banner,
      'approved r30 locked-editor explanation banner',
    ).toBeTruthy();
    expect(banner?.textContent).toContain('force-release');
    const button = [...view.container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent === 'Force release',
    );
    expect(button, 'owner force-release action').toBeTruthy();
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() => forceReleaseLock.mock.calls.length > 0);
    expect(forceReleaseLock).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  it('controls the markup display state explicitly through the editor host', async () => {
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
    expect(vendor.rootProps?.reviewDisplayMode).toBe('all-markup');
    const select = view.container.querySelector(
      'select[aria-label="Markup display"]',
    )!;
    await act(async () => {
      (select as HTMLSelectElement).value = 'simple-markup';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(vendor.editor.setRevisionDisplayMode).toHaveBeenCalledWith(
      'simple-markup',
    );
    await view.unmount();
  });

  it('does not offer version saving from Viewing mode', async () => {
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
    const save = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save version'),
    )!;
    expect(save.disabled).toBe(true);
    await act(async () => {
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(api.saveVersion).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('surfaces save conflicts and offers a reload-latest recovery action', async () => {
    const saveVersion = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('stale base version'), { status: 409 }),
      )
      .mockResolvedValue({
        versionId: '44444444-4444-4444-8444-444444444444',
        sha256: 'a'.repeat(64),
        sizeBytes: 3,
        createdAt: '2026-12-16T00:00:00.000Z',
      });
    const openEditor = vi
      .fn()
      .mockResolvedValueOnce(openWire())
      .mockResolvedValueOnce(
        openWire({
          currentVersionId: '66666666-6666-4666-8666-666666666666',
          currentVersionNumber: 8,
        }),
      );
    const contentUrl = vi.fn(
      (version: number) => `/api/content/docx/${version}`,
    );
    const api = client({ saveVersion, openEditor, contentUrl });
    const onReloadLatest = vi.fn();
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
        onReloadLatest={onReloadLatest}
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
    const save = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save version'),
    )!;
    await act(async () => {
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('newer version exists'),
    );
    expect(saveVersion.mock.calls[0]![0].baseVersionId).toBe(
      '33333333-3333-4333-8333-333333333333',
    );
    const reload = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reload latest',
    );
    expect(reload, 'reload-latest recovery action').toBeTruthy();
    await act(async () => {
      reload!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onReloadLatest).toHaveBeenCalledTimes(1);
    await settleUntil(() => openEditor.mock.calls.length === 2);
    await settleUntil(
      () =>
        !(view.container.textContent ?? '').includes('newer version exists'),
    );
    expect(api.fetchBytes).toHaveBeenLastCalledWith('/api/content/docx/8');
    expect(vendor.editor.load).toHaveBeenCalled();
    await view.unmount();
  });

  it('activates a focused edit revision when opened through a chat deep link', async () => {
    const edit = {
      editId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      status: 'pending' as const,
      reasonSummary: 'Align the payment deadline.',
      revisionAnchor: {
        v: 1 as const,
        partName: '/word/document.xml',
        revisions: [
          {
            kind: 'insert' as const,
            id: '12',
            author: 'Lexon AI',
            date: '2026-12-16T09:31:00.000Z',
            startParagraphId: 'p1',
            startOffset: 4,
            endParagraphId: 'p1',
            endOffset: 24,
          },
        ],
      },
      decidedByUserId: null,
      decidedAt: null,
      createdAt: '2026-12-16T09:31:00.000Z',
      sourceVersionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      resultVersionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      runId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    };
    vendor.review.items = [
      {
        key: 'focused-session-revision-key',
        kind: 'revision',
        revisionKind: 'insert',
        item: {
          addresses: [
            { id: '12', author: 'Lexon AI', date: '2026-12-16T09:31:00.000Z' },
          ],
          ranges: [{ partName: '/word/document.xml' }],
        },
      },
    ];
    const api = client({
      listEdits: vi.fn(async () => ({ edits: [edit] })),
    });
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
        focusEditId={edit.editId}
      />,
    );
    await settleUntil(() =>
      [...view.container.querySelectorAll('button')].some((button) =>
        button.textContent?.includes('Open document at revision'),
      ),
    );
    await settle();
    expect(vendor.review.setActive).toHaveBeenCalledWith(
      'focused-session-revision-key',
      expect.objectContaining({ announce: true }),
    );
    expect(view.container.textContent).toContain('Revision target is in view.');
    await view.unmount();
  });

  it('lists AI edit cards and wires decisions to the backend editor endpoint', async () => {
    const revisionAnchor = {
      v: 1 as const,
      partName: '/word/document.xml',
      revisions: [
        {
          kind: 'insert' as const,
          id: '12',
          author: 'Lexon AI',
          date: '2026-12-16T09:31:00.000Z',
          startParagraphId: 'p1',
          startOffset: 4,
          endParagraphId: 'p1',
          endOffset: 24,
        },
      ],
    };
    const edit = {
      editId: '66666666-6666-4666-8666-666666666666',
      status: 'pending' as const,
      reasonSummary: 'Align the warranty wording.',
      revisionAnchor,
      decidedByUserId: null,
      decidedAt: null,
      createdAt: '2026-12-16T09:31:00.000Z',
      sourceVersionId: '33333333-3333-4333-8333-333333333333',
      resultVersionId: '44444444-4444-4444-8444-444444444444',
      runId: '77777777-7777-4777-8777-777777777777',
    };
    vendor.review.items = [
      {
        key: 'session-revision-key',
        kind: 'revision',
        revisionKind: 'insert',
        item: {
          addresses: [
            { id: '12', author: 'Lexon AI', date: '2026-12-16T09:31:00.000Z' },
          ],
          ranges: [{ partName: '/word/document.xml' }],
        },
      },
    ];
    const api = client({
      listEdits: vi.fn(async () => ({ edits: [edit] })),
      decideEdit: vi.fn(async () => ({
        editId: edit.editId,
        status: 'accepted' as const,
        decision: 'accept' as const,
        decidedAt: '2026-12-16T10:00:00.000Z',
        revisionAnchor,
      })),
    });
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('Align the warranty'),
    );
    expect(view.container.textContent).toContain('AI edits');
    const accept = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Accept edit',
    )!;
    await act(async () => {
      accept.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(
      () => (api.decideEdit as ReturnType<typeof vi.fn>).mock.calls.length > 0,
    );
    expect(api.decideEdit).toHaveBeenCalledWith(edit.editId, {
      decision: 'accept',
    });

    const jump = [...view.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Open document at revision'),
    )!;
    await act(async () => {
      jump.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.setActive).toHaveBeenCalledWith(
      'session-revision-key',
      expect.objectContaining({ announce: true }),
    );
    expect(vendor.editor.scrollToAnchor).not.toHaveBeenCalled();
    expect(vendor.editor.highlightAnchor).not.toHaveBeenCalled();
    await settleUntil(() =>
      (view.container.textContent ?? '').includes(
        'Revision target is in view.',
      ),
    );
    await view.unmount();
  });

  it('wires revision and comment actions through the EigenPal review hook', async () => {
    const revision = {
      key: 'rev-1',
      kind: 'revision',
      revisionKind: 'insert',
      author: 'Lexon AI',
      text: 'menjamin dengan itikad baik',
    };
    const comment = {
      key: 'comment-1',
      kind: 'comment',
      author: 'Rina Kusuma',
      text: 'Please confirm this language.',
      resolved: false,
    };
    vendor.review.items = [revision, comment] as never;
    const api = client();
    const view = await render(
      <DocxEditorShell
        client={api}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('Please confirm'),
    );
    const accept = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent?.includes('Accept'),
    )!;
    await act(async () => {
      accept.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.accept).toHaveBeenCalledWith(revision);

    const input = view.container.querySelector('input[aria-label="Reply"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, 'Confirmed');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    expect(vendor.review.reply).toHaveBeenCalledWith(comment, 'Confirmed');

    const resolve = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Resolve',
    )!;
    await act(async () => {
      resolve.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.resolve).toHaveBeenCalledWith(comment);
    await view.unmount();
  });

  it('pairs replacement revisions and exposes bulk accept and reject decisions', async () => {
    const first = {
      key: 'rev-1',
      kind: 'revision',
      revisionKind: 'replace',
      author: 'Lexon AI',
      text: 'Lampiran A',
    };
    const second = {
      key: 'rev-2',
      kind: 'revision',
      revisionKind: 'replace',
      author: 'Lexon AI',
      text: 'menjamin dengan itikad baik',
    };
    vendor.review.items = [first, second] as never;
    const view = await render(
      <DocxEditorShell
        client={client()}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('Lampiran A'),
    );
    expect(vendor.reviewOptions).toContainEqual({ pairReplacements: true });

    const acceptAll = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Accept all',
    );
    expect(acceptAll, 'bulk accept control').toBeTruthy();
    await act(async () => {
      acceptAll!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.accept).toHaveBeenCalledWith(first);
    expect(vendor.review.accept).toHaveBeenCalledWith(second);

    const rejectAll = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reject all',
    );
    expect(rejectAll, 'bulk reject control').toBeTruthy();
    await act(async () => {
      rejectAll!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.reject).toHaveBeenCalledWith(first);
    expect(vendor.review.reject).toHaveBeenCalledWith(second);
    await view.unmount();
  });

  it('groups comment replies inside their parent thread instead of rendering duplicate actions', async () => {
    const comment = {
      key: 'comment-1',
      id: 'comment-1',
      kind: 'comment',
      author: 'Rina Kusuma',
      text: 'Please confirm this language.',
      resolved: false,
      replyIds: ['reply-1'],
    };
    const reply = {
      key: 'reply-1',
      id: 'reply-1',
      parentId: 'comment-1',
      kind: 'comment',
      author: 'Andi Wijaya',
      text: 'Confirmed.',
      resolved: false,
    };
    vendor.review.items = [comment, reply] as never;
    const view = await render(
      <DocxEditorShell
        client={client()}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('Confirmed.'),
    );
    expect(view.container.textContent).toContain(
      'Please confirm this language.',
    );
    expect(view.container.textContent).toContain('Confirmed.');
    const resolves = [...view.container.querySelectorAll('button')].filter(
      (button) => button.textContent === 'Resolve',
    );
    expect(resolves).toHaveLength(1);
    const replies = [...view.container.querySelectorAll('article')].filter(
      (article) => article.textContent?.includes('Please confirm'),
    );
    expect(replies).toHaveLength(1);
    expect(replies[0]?.textContent).toContain('Confirmed.');
    await view.unmount();
  });

  it('creates a comment through the pinned selection draft and can remove a thread', async () => {
    const comment = {
      key: 'comment-1',
      kind: 'comment',
      author: 'Rina Kusuma',
      text: 'Please confirm this language.',
      resolved: false,
    };
    vendor.review.items = [comment] as never;
    vendor.review.comment = vi.fn(() => true);
    const view = await render(
      <DocxEditorShell
        client={client()}
        author="Andi Wijaya"
        userId="user"
        initialVersionNumber={7}
      />,
    );
    await settleUntil(() =>
      (view.container.textContent ?? '').includes('Please confirm'),
    );
    const add = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add comment',
    )!;
    expect(add).toBeTruthy();
    await act(async () => {
      add.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.addComment.execute).toHaveBeenCalled();
    expect(vendor.editor.retainSelection).toHaveBeenCalled();
    const draft = view.container.querySelector(
      'textarea[aria-label="New comment"]',
    )! as HTMLTextAreaElement;
    expect(draft).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(draft, 'Check this clause against the term sheet.');
      draft.dispatchEvent(new Event('input', { bubbles: true }));
      draft
        .closest('form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    expect(vendor.review.comment).toHaveBeenCalledWith(
      'Check this clause against the term sheet.',
    );
    expect(vendor.editor.releaseSelection).toHaveBeenCalledWith({
      pin: 'selection',
    });

    const remove = [...view.container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Delete',
    )!;
    await act(async () => {
      remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(vendor.review.remove).toHaveBeenCalledWith(comment);
    await view.unmount();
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
