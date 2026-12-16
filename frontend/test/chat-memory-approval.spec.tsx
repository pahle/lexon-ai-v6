import type { ChatTree } from '@lexon/contracts';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatRuntime } from '../src/components/chat/chat-runtime.js';
import { Thread } from '../src/components/assistant-ui/elements/thread.aui.js';
import { render, settle, settleUntil } from './render.js';

// F9 task 7 — the propose_memory approval card and its decision records.
// The fixture strings are the r23 prototype's synthetic memory content (zero
// K1); the operation args mirror the T4b server-enriched shape: scope,
// operation, content, targetItemId/reason, and the nested `display` object
// the validateProposal hook stamps before hashing.

const chatId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const assistantId = '33333333-3333-4333-8333-333333333333';
const runId = '44444444-4444-4444-8444-444444444444';
const operationId = '55555555-5555-4555-8555-555555555555';
const targetItemId = '77777777-7777-4777-8777-777777777777';
const matterId = '88888888-8888-4888-8888-888888888888';
const documentId = '99999999-9999-4999-8999-999999999999';
const editId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sourceVersionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const resultVersionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const snapshotHash = 'a'.repeat(64);
const expiresAt = '2026-11-24T03:42:00.000Z';
const decidedAt = '2026-11-14T03:42:00.000Z';

const addContent =
  'Prefer concise answers with Indonesian legal terms in italics.';
const addReason = 'You asked Lexon to remember this preference.';
const updateContent =
  'The client wants exposure analysis separated into liability, evidence, and recovery.';
const updatePrevious =
  'The client wants exposure analysis separated into liability and evidence.';
const updateReason = 'The client confirmed the extra recovery section.';
const matterScopeLabel = 'Matter memory: PT Sinar Abadi — wanprestasi';

const memoryAddInput = {
  scope: 'user',
  operation: 'add',
  content: addContent,
  reason: addReason,
  display: { scopeLabel: 'Personal memory' },
};

const memoryUpdateInput = {
  scope: 'project',
  operation: 'update',
  content: updateContent,
  targetItemId,
  projectId: matterId,
  reason: updateReason,
  display: {
    scopeLabel: matterScopeLabel,
    previousContent: updatePrevious,
  },
};

const editRevisionAnchor = {
  v: 1 as const,
  partName: '/word/document.xml',
  revisions: [
    {
      kind: 'insert' as const,
      id: '12',
      author: 'Lexon AI (on behalf of Ayu Lestari)',
      date: '2026-11-14T03:42:00.000Z',
      startParagraphId: 'p1',
      startOffset: 4,
      endParagraphId: 'p1',
      endOffset: 24,
    },
  ],
};

const editDocumentOutput = {
  status: 'pending_decision',
  editId,
  documentId,
  documentName: 'contract.docx',
  projectId: matterId,
  sourceVersionId,
  resultVersionId,
  revisionCount: 1,
  reasonSummary: 'Align the payment deadline.',
  revisionAnchor: editRevisionAnchor,
  runId,
  createdAt: '2026-11-14T03:42:00.000Z',
  sha256: 'd'.repeat(64),
};

const completedEditDocumentOp = () => ({
  operationId,
  kind: 'approval',
  status: 'completed',
  approvalRequired: true,
  snapshotHash,
  expiresAt: null,
  decidedAt,
  toolName: 'edit_document',
  input: {
    documentId,
    versionId: sourceVersionId,
    substitutions: [
      {
        find: 'SECRET WARRANTY TEXT',
        replace: 'SECRET REPLACEMENT TEXT',
        reason: 'Align the payment deadline.',
      },
    ],
  },
  output: editDocumentOutput,
});

const memoryOp = (overrides: Record<string, unknown> = {}) => ({
  operationId,
  kind: 'approval',
  status: 'awaiting_approval',
  approvalRequired: true,
  snapshotHash,
  expiresAt,
  decidedAt: null,
  toolName: 'propose_memory',
  input: memoryAddInput,
  ...overrides,
});

function pausedTree(operations: unknown[]): ChatTree {
  return memoryTree(
    'I can save that for you.',
    operations,
    'awaiting_approval',
  );
}

function memoryTree(
  text: string,
  operations: unknown[],
  status = 'completed',
): ChatTree {
  return {
    id: chatId,
    title: 'Remember concise legal answers',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Please remember that I prefer concise answers.',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId,
        text,
        status,
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations,
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  } as ChatTree;
}

const routerPush = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: routerPush }),
  usePathname: () => '/workspace',
}));
vi.mock('../src/lib/chat-title-invalidation.js', () => ({
  subscribeToChatInvalidations: () => () => undefined,
}));
vi.mock('../src/components/shell/workspace-provider.js', () => ({
  useWorkspace: () => ({
    setChatTitle: vi.fn(),
    chatTitleRefreshVersion: 0,
  }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function wrapped(node: ReactNode) {
  return node;
}

type FetchCall = { url: unknown; init: RequestInit | undefined };
const decisionCalls: FetchCall[] = [];
let decisionResponse: Record<string, unknown> = {
  operationId,
  status: 'approved',
  decision: 'approve',
  decidedAt: '2026-11-25T10:00:00.000Z',
};

beforeEach(() => {
  decisionCalls.length = 0;
  decisionResponse = {
    operationId,
    status: 'approved',
    decision: 'approve',
    decidedAt: '2026-11-25T10:00:00.000Z',
  };
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      if (typeof url === 'string' && url.includes('/editor/edits/')) {
        decisionCalls.push({ url, init });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              editId,
              status: 'accepted',
              decision: 'accept',
              decidedAt: '2026-11-14T03:44:00.000Z',
              revisionAnchor: editRevisionAnchor,
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          ),
        );
      }
      if (typeof url === 'string' && url.includes('/decision')) {
        decisionCalls.push({ url, init });
        return Promise.resolve(
          new Response(JSON.stringify(decisionResponse), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return new Promise<Response>(() => undefined);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function press(
  container: HTMLElement,
  key: string,
  init: KeyboardEventInit = {},
) {
  await act(async () => {
    container.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  await settle();
}

async function mount(tree: ChatTree) {
  const view = await render(
    wrapped(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={tree.id} tree={tree}>
        <Thread displayName="Ada" />
      </ChatRuntime>,
    ),
  );
  await settle();
  return view;
}

async function mountPaused(operations: unknown[]) {
  const view = await mount(pausedTree(operations));
  await settleUntil(
    () => view.container.querySelector('[data-slot="operation-dock"]') !== null,
  );
  return view;
}

function dockOf(view: { container: HTMLElement }) {
  return view.container.querySelector(
    '[data-slot="operation-dock"]',
  ) as HTMLElement;
}

function rowLabels(dock: HTMLElement) {
  return [...dock.querySelectorAll('dt')].map((dt) => dt.textContent);
}

// ---- the pending approval card ----

it('renders the add card: header, scope, proposed memory, and reason — never the raw args', async () => {
  const view = await mountPaused([memoryOp()]);
  try {
    const dock = dockOf(view);
    expect(dock.textContent).toContain('Lexon wants to save a memory');
    expect(rowLabels(dock)).toEqual(['Scope', 'Memory', 'Reason']);
    expect(dock.textContent).toContain('Personal memory');
    expect(dock.textContent).toContain(addContent);
    expect(dock.textContent).toContain(addReason);
    // The stored args' internal keys and identifiers never leak into the
    // card: no scope/operation enum row, no target or project ids.
    expect(dock.textContent).not.toContain('targetItemId');
    expect(dock.textContent).not.toContain(targetItemId);
    expect(dock.textContent).not.toContain(matterId);
    expect(rowLabels(dock)).not.toContain('Operation');
    expect(rowLabels(dock)).not.toContain('Display');
    expect(rowLabels(dock)).not.toContain('Content');
    expect(rowLabels(dock)).not.toContain('Project id');
    // The r23 capture markers prove the real implementation renders the state.
    expect(dock.hasAttribute('data-memory-approval')).toBe(true);
    expect(dock.querySelector('[data-memory-scope]')).not.toBeNull();
    expect(dock.querySelector('[data-memory-proposed]')).not.toBeNull();
    expect(dock.querySelector('[data-memory-reason]')).not.toBeNull();
    expect(dock.querySelector('[data-memory-previous]')).toBeNull();
    // r23: the scope label reads bold, the proposed memory in weight 500.
    const scope = [...dock.querySelectorAll('dd')].find((dd) =>
      dd.textContent?.includes('Personal memory'),
    )!;
    expect(scope.className).toMatch(/font-(bold|semibold)/);
    const proposed = dock.querySelector(
      '[data-memory-proposed]',
    ) as HTMLElement;
    expect(proposed.className).toContain('font-medium');
    // The footer keeps the expiry left and the Reject/Approve pair right.
    expect(dock.textContent).toContain('Expires');
    const buttons = [...dock.querySelectorAll('button')].map(
      (button) => button.textContent,
    );
    expect(buttons.join('|')).toContain('Reject');
    expect(buttons.join('|')).toContain('Approve');
  } finally {
    await view.unmount();
  }
});

it('renders the update card: struck current memory beside the new text', async () => {
  const view = await mountPaused([memoryOp({ input: memoryUpdateInput })]);
  try {
    const dock = dockOf(view);
    expect(dock.textContent).toContain('Lexon wants to update a memory');
    expect(rowLabels(dock)).toEqual([
      'Scope',
      'Current memory',
      'New memory',
      'Reason',
    ]);
    expect(dock.textContent).toContain(matterScopeLabel);
    const previous = dock.querySelector(
      '[data-memory-previous]',
    ) as HTMLElement;
    expect(previous).not.toBeNull();
    // The previous content is struck through in the red-text strike color,
    // muted body (r23 .memold).
    const struck = previous.querySelector('s') as HTMLElement;
    expect(struck).not.toBeNull();
    expect(struck.textContent).toBe(updatePrevious);
    expect(struck.className).toContain('line-through');
    expect(struck.className).toContain('text-muted-foreground');
    expect(struck.className).toContain('decoration-(--lexon-red-text)');
    const proposed = dock.querySelector(
      '[data-memory-proposed]',
    ) as HTMLElement;
    expect(proposed.textContent).toBe(updateContent);
    expect(proposed.className).toContain('font-medium');
  } finally {
    await view.unmount();
  }
});

it('omits the reason row when the proposal carries no reason', async () => {
  const withoutReason = { ...memoryAddInput } as Record<string, unknown>;
  delete withoutReason.reason;
  const view = await mountPaused([memoryOp({ input: withoutReason })]);
  try {
    const dock = dockOf(view);
    expect(rowLabels(dock)).toEqual(['Scope', 'Memory']);
    expect(dock.querySelector('[data-memory-reason]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it('falls back to the scope enum label when the enriched display is absent', async () => {
  const withoutDisplay = { ...memoryAddInput } as Record<string, unknown>;
  delete withoutDisplay.display;
  const view = await mountPaused([memoryOp({ input: withoutDisplay })]);
  try {
    const dock = dockOf(view);
    expect(dock.textContent).toContain('Personal memory');
  } finally {
    await view.unmount();
  }
  const projectWithoutDisplay = { ...memoryUpdateInput } as Record<
    string,
    unknown
  >;
  delete projectWithoutDisplay.display;
  const second = await mountPaused([
    memoryOp({ input: projectWithoutDisplay }),
  ]);
  try {
    expect(dockOf(second).textContent).toContain('Matter memory');
  } finally {
    await second.unmount();
  }
});

it('keeps multi-line memory content in pre-wrap so newlines survive', async () => {
  const multiline = {
    ...memoryAddInput,
    content: 'First preference line.\nSecond preference line.',
  };
  const view = await mountPaused([memoryOp({ input: multiline })]);
  try {
    const proposed = dockOf(view).querySelector(
      '[data-memory-proposed]',
    ) as HTMLElement;
    expect(proposed.className).toContain('whitespace-pre-wrap');
    expect(proposed.textContent).toContain('Second preference line.');
  } finally {
    await view.unmount();
  }
});

it('Ctrl+Enter approves the memory proposal and Enter alone never does', async () => {
  const view = await mountPaused([memoryOp()]);
  try {
    const dock = dockOf(view);
    await press(dock, 'Enter');
    expect(decisionCalls).toHaveLength(0);
    await press(dock, 'Enter', { ctrlKey: true });
    await settleUntil(() => decisionCalls.length === 1);
    const body = JSON.parse(String(decisionCalls[0]?.init?.body));
    expect(decisionCalls[0]?.url).toBe(
      `/api/runs/${runId}/operations/${operationId}/decision`,
    );
    expect(body).toEqual({ snapshotHash, action: 'approve' });
  } finally {
    await view.unmount();
  }
});

it('renders edit_document approvals as bounded metadata without document content', async () => {
  const input = {
    documentId: '99999999-9999-4999-8999-999999999999',
    versionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    display: {
      documentName: 'contract.docx',
      targetVersionLabel: 'v7 · current when proposed',
    },
    substitutions: [
      {
        find: 'SECRET WARRANTY TEXT',
        replace: 'SECRET REPLACEMENT TEXT',
        contextBefore: 'SECRET CONTEXT BEFORE',
        contextAfter: 'SECRET CONTEXT AFTER',
        reason: 'Align the warranty wording.',
      },
    ],
  };
  const view = await mountPaused([
    memoryOp({ toolName: 'edit_document', input }),
  ]);
  try {
    const dock = dockOf(view);
    expect(dock.textContent).toContain('Lexon wants to edit contract.docx');
    expect(dock.textContent).toContain('v7 · current when proposed');
    expect(dock.textContent).toContain('Approve edit');
    expect(dock.textContent).toContain(
      'the document text stays hidden from logs',
    );
    expect(rowLabels(dock)).toEqual([
      'Document',
      'Target version',
      'Substitutions',
      'Reason',
    ]);
    expect(dock.textContent).toContain('1 bounded replacement');
    expect(dock.textContent).toContain('Align the warranty wording.');
    expect(dock.textContent).not.toContain('SECRET WARRANTY TEXT');
    expect(dock.textContent).not.toContain('SECRET REPLACEMENT TEXT');
    expect(dock.textContent).not.toContain('SECRET CONTEXT BEFORE');
    expect(dock.textContent).not.toContain('SECRET CONTEXT AFTER');
  } finally {
    await view.unmount();
  }
});

it('renders a completed edit_document operation as a content-free chat decision card and sends the editor decision', async () => {
  routerPush.mockClear();
  const view = await mount(
    memoryTree('I applied the bounded redline for review.', [
      completedEditDocumentOp(),
    ]),
  );
  try {
    const card = view.container.querySelector(
      '[data-document-edit-card]',
    ) as HTMLElement | null;
    expect(card).not.toBeNull();
    const cardElement = card!;
    expect(cardElement.textContent).toContain('Document edit ready for review');
    expect(cardElement.textContent).toContain('Pending');
    expect(cardElement.textContent).toContain('contract.docx');
    expect(cardElement.textContent).toContain('Align the payment deadline.');
    expect(cardElement.textContent).not.toContain('SECRET WARRANTY TEXT');
    expect(cardElement.textContent).not.toContain('SECRET REPLACEMENT TEXT');
    expect(view.container.textContent).not.toContain('SECRET WARRANTY TEXT');

    const jump = [...cardElement.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Open document at revision'),
    )!;
    await act(async () => {
      jump.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(routerPush).toHaveBeenCalledWith(
      `/matters/${matterId}/documents/${documentId}?focusEdit=${editId}`,
    );

    const libraryCard = await mount(
      memoryTree('I applied the bounded redline for review.', [
        {
          ...completedEditDocumentOp(),
          output: {
            ...editDocumentOutput,
            projectId: undefined,
            libraryScope: 'personal',
            libraryKind: 'files',
          },
        },
      ]),
    );
    try {
      const libraryJump = [
        ...libraryCard.container.querySelectorAll('button'),
      ].find((button) =>
        button.textContent?.includes('Open document at revision'),
      )!;
      routerPush.mockClear();
      await act(async () => {
        libraryJump.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(routerPush).toHaveBeenCalledWith(
        `/library/personal/files/documents/${documentId}?focusEdit=${editId}`,
      );
    } finally {
      await libraryCard.unmount();
    }

    const accept = [...cardElement.querySelectorAll('button')].find(
      (button) => button.textContent === 'Accept edit',
    )!;
    await act(async () => {
      accept.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settleUntil(() => decisionCalls.length === 1);
    expect(decisionCalls[0]!.url).toBe(
      `/api/projects/${matterId}/documents/${documentId}/editor/edits/${editId}/decision`,
    );
    expect(JSON.parse(String(decisionCalls[0]!.init?.body))).toEqual({
      decision: 'accept',
    });
    await settleUntil(
      () => cardElement.textContent?.includes('Accepted') === true,
    );
  } finally {
    await view.unmount();
  }
});

// ---- the compact decision records ----

function recordRow(view: { container: HTMLElement }) {
  return view.container.querySelector(
    '[data-slot="decision-record"] button',
  ) as HTMLElement;
}

it('prints "Saved to memory" for an approved proposal as a quiet muted row', async () => {
  const view = await mount(
    memoryTree('I can save that for you.\n\nIt is saved.', [
      memoryOp({
        status: 'completed',
        decidedAt,
        output: { saved: true, scope: 'user', operation: 'add' },
      }),
    ]),
  );
  try {
    const row = recordRow(view);
    expect(row.textContent).toContain('Saved to memory');
    expect(row.className).not.toContain('lexon-red-text');
  } finally {
    await view.unmount();
  }
});

it('prints the rejected and expired memory records in the red denied tone', async () => {
  const statuses = [
    ['rejected', 'You rejected the memory', 'lucide-circle-x'],
    ['expired', 'Memory proposal expired after 24 hours', 'lucide-hourglass'],
  ] as const;
  for (const [status, label, iconClass] of statuses) {
    const view = await mount(
      memoryTree('I can save that for you.\n\nUnderstood.', [
        memoryOp({
          status,
          decidedAt,
          output: { denied: true },
        }),
      ]),
    );
    try {
      const row = recordRow(view);
      expect(row.textContent).toContain(label);
      expect(row.className).toContain('lexon-red-text');
      const icon = row.querySelector('svg');
      expect(icon?.getAttribute('class') ?? '').toContain(iconClass);
    } finally {
      await view.unmount();
    }
  }
});

it('surfaces an execute-time refusal as a failed record even when the operation completed', async () => {
  const cases = [
    ['memory_target_missing', 'the item was deleted'],
    ['memory_disabled', 'memory was turned off'],
    ['memory_cap_reached', 'memory is full'],
    ['memory_scope_unavailable', 'sharing or access changed'],
  ] as const;
  for (const [refusal, copy] of cases) {
    const view = await mount(
      memoryTree('I can save that for you.\n\nIt could not be saved.', [
        memoryOp({
          status: 'completed',
          decidedAt,
          output: { saved: false, scope: 'user', operation: 'add', refusal },
        }),
      ]),
    );
    try {
      const row = recordRow(view);
      expect(row.textContent).toContain('Couldn’t save the memory');
      expect(row.textContent).toContain(copy);
      expect(row.className).toContain('lexon-red-text');
      const icon = row.querySelector('svg');
      expect(icon?.getAttribute('class') ?? '').toContain(
        'lucide-circle-alert',
      );
    } finally {
      await view.unmount();
    }
  }
});

it('surfaces a pre-pause refusal with the same user-appropriate copy', async () => {
  const view = await mount(
    memoryTree('I can save that for you.\n\nMemory is full.', [
      memoryOp({
        status: 'failed',
        approvalRequired: false,
        decidedAt,
        output: { refused: 'memory_cap_reached' },
      }),
    ]),
  );
  try {
    const row = recordRow(view);
    expect(row.textContent).toContain('memory is full');
    expect(row.className).toContain('lexon-red-text');
  } finally {
    await view.unmount();
  }
});

it('prints the generic failure copy when no refusal code is stored', async () => {
  const view = await mount(
    memoryTree('I can save that for you.\n\nIt failed.', [
      memoryOp({
        status: 'failed',
        decidedAt,
        output: { errorCode: 'AI_TOOL_TIMEOUT' },
      }),
    ]),
  );
  try {
    const row = recordRow(view);
    expect(row.textContent).toContain('Couldn’t save the memory');
    expect(row.textContent).not.toContain('—');
    expect(row.className).toContain('lexon-red-text');
  } finally {
    await view.unmount();
  }
});

it('expands a decided memory row into the memory field list, never raw args', async () => {
  const view = await mount(
    memoryTree('I can update that.\n\nIt is saved.', [
      memoryOp({
        status: 'completed',
        input: memoryUpdateInput,
        decidedAt,
        output: { saved: true, scope: 'project', operation: 'update' },
      }),
    ]),
  );
  try {
    const row = recordRow(view);
    await act(async () => {
      row.click();
    });
    await settle();
    const container = view.container.textContent ?? '';
    for (const text of [
      'Scope',
      matterScopeLabel,
      'Current memory',
      updatePrevious,
      'New memory',
      updateContent,
      'Reason',
      updateReason,
    ])
      expect(container).toContain(text);
    // No raw keys or stored identifiers leak into the expansion.
    for (const raw of [
      'targetItemId',
      targetItemId,
      matterId,
      'projectId',
      'scopeLabel',
      'previousContent',
      'ai_proposed',
    ])
      expect(container).not.toContain(raw);
  } finally {
    await view.unmount();
  }
});

it('never echoes the proposed memory content in a saved confirmation result section', async () => {
  const view = await mount(
    memoryTree('I can save that for you.\n\nIt is saved.', [
      memoryOp({
        status: 'completed',
        decidedAt,
        output: { saved: true, scope: 'user', operation: 'add' },
      }),
    ]),
  );
  try {
    const row = recordRow(view);
    await act(async () => {
      row.click();
    });
    await settle();
    // The result payload is a non-sensitive confirmation: there is no
    // Result section with rows for it.
    expect(view.container.textContent).not.toContain('Result');
  } finally {
    await view.unmount();
  }
});
