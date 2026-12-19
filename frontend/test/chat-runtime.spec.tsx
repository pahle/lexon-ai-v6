import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useChat } from '@ai-sdk/react';
import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai';
import { useAISDKRuntime } from '@assistant-ui/ai-sdk';
import {
  ComposerPrimitive,
  AssistantRuntimeProvider,
  ExportedMessageRepository,
  type ThreadMessage,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  useAui,
} from '@assistant-ui/react';
import type { ChatMessage, ChatTree } from '@lexon/contracts';
import {
  ChatRuntime,
  isTreePollEnabled,
  reconcileCanonicalTerminalMessages,
  repairActiveRunParentage,
} from '../src/components/chat/chat-runtime.js';
import { Thread } from '../src/components/assistant-ui/elements/thread.aui.js';
import {
  ProofMessage,
  RuntimeProofControls,
} from './fixtures/chat-runtime-proof.js';
import {
  LexonChatTransport,
  type ChatUIMessage,
} from '../src/lib/chat-transport.js';
import { render } from './render.js';
import { expect, it, vi } from 'vitest';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(globalThis, {
  ResizeObserver: class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

const makeMessage = (
  id: string,
  role: 'user' | 'assistant',
  text: string,
): UIMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
});

function makeActiveTree(
  status: 'running' | 'cancelling' | 'cancelled',
): ChatTree {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  return {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: '44444444-4444-4444-8444-444444444444',
        text: 'Partial answer',
        status,
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
}

it('seeds the persisted parent-linked tree once and reports an explicit branch switch', async () => {
  const user = makeMessage('user-1', 'user', 'Question');
  const answerA = makeMessage('answer-a', 'assistant', 'Answer A');
  const answerB = makeMessage('answer-b', 'assistant', 'Answer B');
  const onBranchChange = vi.fn();
  let runtime: ReturnType<typeof useAISDKRuntime> | undefined;

  function Probe() {
    const chat = useChat({ id: 'chat-1', resume: false });
    runtime = useAISDKRuntime(chat, {
      messageRepository: {
        headId: answerA.id,
        messages: [
          { parentId: null, message: user },
          { parentId: user.id, message: answerA },
          { parentId: user.id, message: answerB },
        ],
      },
      unstable_onBranchChange: onBranchChange,
    });
    return <AssistantRuntimeProvider runtime={runtime} />;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  expect(runtime).toBeDefined();
  expect(
    runtime!.thread.getState().messages.map((message) => message.id),
  ).toEqual(['user-1', 'answer-a']);

  await act(async () =>
    runtime!.thread.getMessageById('answer-a').switchToBranch({
      branchId: 'answer-b',
    }),
  );
  expect(
    runtime!.thread.getState().messages.map((message) => message.id),
  ).toEqual(['user-1', 'answer-b']);
  expect(onBranchChange).toHaveBeenCalledWith({
    headId: 'answer-b',
    visibleMessageIds: ['user-1', 'answer-b'],
  });

  await act(async () => root.unmount());
});

it('routes the visible composer Stop control through server cancellation before stream abort', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const stopOrder: string[] = [];
  let bodyCancelled = false;
  let observedStatus: { type: string; reason?: string } | null | undefined;
  function PublicStateProbe() {
    const status = useAuiState(
      (state) =>
        state.thread.messages.find((message) => message.id === assistantId)
          ?.status,
    );
    useEffect(() => {
      observedStatus = status;
    }, [status]);
    return null;
  }
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `/api/runs/${runId}/cancel`) {
      expect(init?.method).toBe('POST');
      stopOrder.push('server-cancel');
      return new Response(null, { status: 204 });
    }
    expect(url).toBe(`/api/runs/${runId}/events`);
    return new Response(
      new ReadableStream<Uint8Array>({
        cancel() {
          bodyCancelled = true;
          stopOrder.push('stream-abort');
        },
      }),
      {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'snapshot',
        },
      },
    );
  });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal('fetch', fetch);
  const tree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId,
        text: '',
        status: 'running',
        reasoningSummary: 'The clause allocates liability.',
        reasoningDurationMs: 2_300,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={chatId} tree={tree}>
        <Thread displayName="Ada" />
        <PublicStateProbe />
      </ChatRuntime>,
    );
  });
  await act(async () => Promise.resolve());

  expect(
    fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
  ).toBe(true);
  expect(
    container.querySelector<HTMLTextAreaElement>('textarea')?.placeholder,
  ).toBe('Lexon is answering…');
  expect(container.textContent).toContain('Thinking…');
  expect(container.textContent).not.toContain('Thought for');
  const stopButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Stop generating"]',
  );
  if (!stopButton)
    throw new Error(
      'The accessible Composer Stop generating control is missing.',
    );
  await act(async () => {
    stopButton.click();
    await Promise.resolve();
  });

  expect(fetch.mock.calls.map(([input]) => String(input))).toContain(
    `/api/runs/${runId}/cancel`,
  );
  expect(bodyCancelled).toBe(true);
  expect(stopOrder).toEqual(['server-cancel', 'stream-abort']);
  expect(observedStatus).toMatchObject({
    type: 'incomplete',
    reason: 'cancelled',
  });
  await act(async () => root.unmount());
  vi.stubGlobal('fetch', originalFetch);
});

it('recovers a cancelling run and unlocks the composer from terminal SSE reconciliation', async () => {
  const initialTree = makeActiveTree('cancelling');
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const originalFetch = globalThis.fetch;
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/events'))
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
          },
        }),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      );
    if (url.endsWith('/cancel')) return new Response(null, { status: 204 });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetch);

  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={initialTree.id}
      tree={initialTree}
    >
      <Thread displayName="Ada" />
    </ChatRuntime>,
  );
  try {
    const input = view.container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Message input"]',
    );
    if (!input) throw new Error('The public message composer did not render.');
    const setTextarea = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setTextarea.call(input, 'A follow-up question');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const stop = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Stop generating"]',
    );
    expect(stop).not.toBeNull();
    const sendWhileActive = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Send message"]',
    );
    expect(sendWhileActive === null || sendWhileActive.disabled).toBe(true);
    await vi.waitFor(() => {
      expect(
        fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
      ).toBe(true);
    });

    const terminalFrames = [
      {
        version: 1,
        type: 'status',
        runId: '44444444-4444-4444-8444-444444444444',
        status: 'cancelled',
      },
      {
        version: 1,
        type: 'finish',
        runId: '44444444-4444-4444-8444-444444444444',
      },
    ];
    await act(async () => {
      streamController?.enqueue(
        new TextEncoder().encode(
          terminalFrames
            .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
            .join(''),
        ),
      );
    });
    await vi.waitFor(() => {
      expect(
        view.container.querySelector('[aria-label="Stop generating"]'),
      ).toBeNull();
    });
    expect(
      view.container.querySelector('[aria-label="Stop generating"]'),
    ).toBeNull();
    const sendAfterTerminal = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Send message"]',
    );
    expect(sendAfterTerminal).not.toBeNull();
    expect(sendAfterTerminal?.disabled).toBe(false);
  } finally {
    await view.unmount();
    vi.stubGlobal('fetch', originalFetch);
  }
});

it('shows Stop and blocks sending while the initial active-run request awaits headers', async () => {
  const initialTree = makeActiveTree('running');
  const originalFetch = globalThis.fetch;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/events')) {
      const requestSignal = init?.signal;
      return new Promise<Response>((resolve) => {
        const finishAbortedRequest = () =>
          resolve(
            new Response(new ReadableStream<Uint8Array>(), {
              headers: {
                'content-type': 'text/event-stream',
                'x-lexon-stream-recovery-result': 'snapshot',
              },
            }),
          );
        if (requestSignal?.aborted) finishAbortedRequest();
        else
          requestSignal?.addEventListener('abort', finishAbortedRequest, {
            once: true,
          });
      });
    }
    if (url.endsWith('/cancel')) return new Response(null, { status: 204 });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetch);

  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={initialTree.id}
      tree={initialTree}
    >
      <Thread displayName="Ada" />
    </ChatRuntime>,
  );
  try {
    await vi.waitFor(() => {
      expect(
        fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
      ).toBe(true);
    });
    const input = view.container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Message input"]',
    );
    if (!input) throw new Error('The public message composer did not render.');
    const setTextarea = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setTextarea.call(input, 'A follow-up question');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      view.container.querySelector('[aria-label="Stop generating"]'),
    ).not.toBeNull();
    const sendWhileActive = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Send message"]',
    );
    expect(sendWhileActive === null || sendWhileActive.disabled).toBe(true);

    await act(async () => {
      view.container
        .querySelector<HTMLButtonElement>('[aria-label="Stop generating"]')
        ?.click();
    });
    expect(fetch.mock.calls.map(([input]) => String(input))).toContain(
      '/api/runs/44444444-4444-4444-8444-444444444444/cancel',
    );
    const sendWhileCancelling = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Send message"]',
    );
    expect(sendWhileCancelling === null || sendWhileCancelling.disabled).toBe(
      true,
    );
  } finally {
    await view.unmount();
    vi.stubGlobal('fetch', originalFetch);
  }
});

it('keeps the full external repository when the visible server branch changes', async () => {
  const onBranchChange = vi.fn();
  const hiddenSibling = makeMessage('answer-b', 'assistant', 'Answer B');
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: 'user-1', role: 'user', content: 'Question' },
      },
      {
        parentId: 'user-1',
        message: { id: 'answer-a', role: 'assistant', content: 'Answer A' },
      },
      {
        parentId: 'user-1',
        message: {
          id: hiddenSibling.id,
          role: 'assistant',
          content: 'Answer B',
        },
      },
    ],
    { headId: 'answer-a' },
  );
  let runtime: ReturnType<typeof useExternalStoreRuntime> | undefined;

  function Probe() {
    runtime = useExternalStoreRuntime<ThreadMessage>({
      messageRepository: repository,
      setMessages: () => {},
      onNew: async () => {},
      unstable_onBranchChange: onBranchChange,
    });
    return <AssistantRuntimeProvider runtime={runtime} />;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  await act(async () =>
    runtime!.thread
      .getMessageById('answer-a')
      .switchToBranch({ branchId: 'answer-b' }),
  );

  expect(onBranchChange).toHaveBeenCalledWith({
    headId: 'answer-b',
    visibleMessageIds: ['user-1', 'answer-b'],
  });
  expect(
    runtime!.thread
      .export()
      .messages.map(({ message }) => message.id)
      .sort(),
  ).toEqual(['answer-a', 'answer-b', 'user-1'].sort());
  expect(repository.messages.map(({ message }) => message.id).sort()).toEqual(
    ['answer-a', 'answer-b', 'user-1'].sort(),
  );
  await act(async () => root.unmount());
});

it('renders the exact persisted chat tree through ChatRuntime after an asynchronous tree load', async () => {
  const tree: ChatTree = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Runtime proof',
    messages: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        role: 'user',
        parentId: null,
        text: 'baseline runtime proof prompt',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        role: 'assistant',
        parentId: '22222222-2222-4222-8222-222222222222',
        runId: '44444444-4444-4444-8444-444444444444',
        text: 'Scripted answer: baseline runtime proof prompt',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: '33333333-3333-4333-8333-333333333333',
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={tree.id} tree={tree}>
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    );
  });

  expect(container.textContent).toContain(
    'Scripted answer: baseline runtime proof prompt',
  );
  expect(
    container
      .querySelector('[data-role="assistant"]')
      ?.getAttribute('data-part-state'),
  ).toBe('[{"type":"text","textLength":46}]');
  await act(async () => root.unmount());
});

it('settles the public runtime on terminal finish while the SSE response body remains open', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const snapshotSse = (status: 'running' | 'completed', text: string) => {
    const frames = [
      {
        version: 1,
        type: 'snapshot-start',
        reset: true,
        snapshot: {
          runId,
          messageId: assistantId,
          attemptId: null,
          generation: null,
          revision: 0,
          eventId: null,
          status,
          errorCode: null,
          reasoningDurationMs: null,
        },
        partCount: 1,
        operationCount: 0,
      },
      {
        version: 1,
        type: 'snapshot-part',
        partIndex: 0,
        chunkIndex: 0,
        partType: 'text',
        id: 'answer-text',
        text,
        final: true,
      },
      {
        version: 1,
        type: 'snapshot-end',
        partCount: 1,
        operationCount: 0,
      },
    ];
    return frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('');
  };
  let bodyCancelled = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let requestSignal: AbortSignal | undefined;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe(`/api/runs/${runId}/events`);
    requestSignal = init?.signal ?? undefined;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          controller.enqueue(
            new TextEncoder().encode(snapshotSse('running', 'Partial answer.')),
          );
        },
        cancel() {
          bodyCancelled = true;
        },
      }),
      {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'snapshot',
        },
      },
    );
  });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal('fetch', fetch);
  const tree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId,
        text: 'Partial answer',
        status: 'running',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  let finishQueued = false;
  let sawRunning = false;
  let resolveRunning: (() => void) | undefined;
  let resolveSettled: (() => void) | undefined;
  const runtimeRunning = new Promise<void>((resolve) => {
    resolveRunning = resolve;
  });
  const runtimeSettled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });

  function RuntimeState() {
    const isRunning = useAuiState((state) => state.thread.isRunning);
    useEffect(() => {
      if (isRunning) {
        sawRunning = true;
        resolveRunning?.();
      } else if (finishQueued && sawRunning) {
        resolveSettled?.();
      }
    }, [isRunning]);
    return (
      <output data-testid="runtime-is-running">{String(isRunning)}</output>
    );
  }

  try {
    await act(async () => {
      root.render(
        <ChatRuntime actorScope="tenant-1:user-1" chatId={chatId} tree={tree}>
          <RuntimeProofControls />
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages>
              {() => <ProofMessage />}
            </ThreadPrimitive.Messages>
            <ComposerPrimitive.Root>
              <ComposerPrimitive.Input aria-label="Message" />
              <ComposerPrimitive.Send>Send</ComposerPrimitive.Send>
            </ComposerPrimitive.Root>
            <RuntimeState />
          </ThreadPrimitive.Root>
        </ChatRuntime>,
      );
    });
    await act(async () => runtimeRunning);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Partial answer');
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="proof-edit"]')
        ?.disabled,
    ).toBe(true);
    expect(
      container.querySelector<HTMLButtonElement>(
        '[data-testid="proof-edit-root"]',
      )?.disabled,
    ).toBe(true);
    expect(
      container.querySelector<HTMLButtonElement>(
        '[data-testid="proof-regenerate"]',
      )?.disabled,
    ).toBe(true);
    finishQueued = true;
    await act(async () => {
      streamController?.enqueue(
        new TextEncoder().encode(snapshotSse('completed', 'Terminal answer.')),
      );
    });
    await act(async () => runtimeSettled);
    expect(container.textContent).toContain('Terminal answer.');
    expect(
      container.querySelector('[data-testid="runtime-is-running"]')
        ?.textContent,
    ).toBe('false');
    expect(container.querySelector('button')?.disabled).toBe(false);
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="proof-edit"]')
        ?.disabled,
    ).toBe(false);
    expect(bodyCancelled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    vi.stubGlobal('fetch', originalFetch);
  }
  expect(bodyCancelled).toBe(true);
  expect(requestSignal?.aborted).toBe(false);
});

it('sends through the external runtime, streams chunks, then replaces its overlay with the canonical server tree', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let sendPrompt: (() => Promise<void>) | undefined;
  const frames = [
    { version: 1, type: 'start', runId, messageId: assistantId },
    { version: 1, type: 'text-start', runId, id: 'attempt-1-text' },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: 'attempt-1-text',
      delta: 'Scripted external answer',
    },
    { version: 1, type: 'text-end', runId, id: 'attempt-1-text' },
    { version: 1, type: 'status', runId, status: 'completed' },
    { version: 1, type: 'finish', runId },
  ];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId: string;
        parentMessageId: string | null;
        text: string;
        effort: 'high' | 'max';
      };
      serverTree = {
        ...serverTree,
        messages: [
          {
            id: request.userMessageId,
            role: 'user',
            parentId: request.parentMessageId,
            text: request.text,
            effort: request.effort,
            createdAt: '2026-11-11T00:00:00.000Z',
          },
          {
            id: assistantId,
            role: 'assistant',
            parentId: request.userMessageId,
            runId,
            text: 'Scripted external answer',
            status: 'completed',
            reasoningSummary: null,
            reasoningDurationMs: null,
            feedback: null,
            operations: [],
            createdAt: '2026-11-11T00:00:01.000Z',
          },
        ],
        viewedLeafId: assistantId,
        updatedAt: '2026-11-11T00:00:01.000Z',
      };
      return Response.json(
        {
          chatId,
          userMessageId: request.userMessageId,
          assistantMessageId: assistantId,
          runId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/events'))
      return new Response(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      );
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  function ComposerProbe() {
    const aui = useAui();
    const composer = aui.thread.composer();
    sendPrompt = async () => {
      composer.setText('external store prompt');
      await composer.send();
    };
    return null;
  }
  const initialTree: ChatTree = { ...serverTree };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={initialTree}
      >
        <ComposerProbe />
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );
  await act(async () => {
    await sendPrompt!();
  });

  expect(
    fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
  ).toBe(true);
  expect(container.textContent).toContain('Scripted external answer');
  const mutationCall = fetch.mock.calls.find(
    ([input, init]) =>
      String(input).endsWith('/messages') && init?.method === 'POST',
  );
  const mutation = JSON.parse(String(mutationCall?.[1]?.body)) as Record<
    string,
    unknown
  >;
  expect(mutation).toMatchObject({
    parentMessageId: null,
    text: 'external store prompt',
  });
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('does not clobber an un-armed submission racing the canonical terminal import', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let editFirst: (() => Promise<void>) | undefined;
  let sendFirst: (() => Promise<void>) | undefined;
  let firstUserMessageId: string | undefined;
  // The edit POST hangs so its run never arms before the terminal pass
  // completes — reproducing the CI clobber window.
  let releaseEditPost: (() => void) | undefined;
  let editPostInit: RequestInit | undefined;
  const editPostGate = new Promise<void>((resolve) => {
    releaseEditPost = resolve;
  });
  let firstPostSeen = false;
  const frames = [
    { version: 1, type: 'start', runId, messageId: assistantId },
    { version: 1, type: 'text-start', runId, id: 'attempt-1-text' },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: 'attempt-1-text',
      delta: 'First answer',
    },
    { version: 1, type: 'text-end', runId, id: 'attempt-1-text' },
  ];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/edit') && init?.method === 'POST') {
      // Edit submission: hang until released so its run never arms before
      // the terminal pass completes — the CI clobber window.
      editPostInit = init;
      await editPostGate;
      return Response.json(
        {
          chatId,
          runId: '55555555-5555-4555-8555-555555555555',
          assistantMessageId: '66666666-6666-4666-8666-666666666666',
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId?: string;
        parentMessageId?: string | null;
        text?: string;
        effort?: 'high' | 'max';
        editedMessageId?: string;
      };
      if (!firstPostSeen) {
        firstPostSeen = true;
        firstUserMessageId = request.userMessageId;
        serverTree = {
          ...serverTree,
          messages: [
            {
              id: request.userMessageId!,
              role: 'user',
              parentId: null,
              text: request.text!,
              effort: request.effort!,
              createdAt: '2026-11-11T00:00:00.000Z',
            },
            {
              id: assistantId,
              role: 'assistant',
              parentId: request.userMessageId!,
              runId,
              text: 'First answer',
              status: 'completed',
              reasoningSummary: null,
              reasoningDurationMs: null,
              feedback: null,
              operations: [],
              createdAt: '2026-11-11T00:00:01.000Z',
            },
          ],
          viewedLeafId: assistantId,
          updatedAt: '2026-11-11T00:00:01.000Z',
        };
        return Response.json(
          {
            chatId,
            userMessageId: request.userMessageId,
            assistantMessageId: assistantId,
            runId,
          },
          { status: 201 },
        );
      }
      // Edit submission: hang until released so its run never arms.
      await editPostGate;
      return Response.json({ chatId }, { status: 201 });
    }
    if (path.endsWith('/events')) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of frames) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
            );
          }
          // Never close: the SDK stays streaming while the wire tree is
          // already terminal — the decoupling that opens the stop grace.
        },
      });
      return new Response(stream, {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'live',
        },
      });
    }
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  function ComposerProbe() {
    const aui = useAui();
    const composer = aui.thread.composer();
    editFirst = async () => {
      if (!firstUserMessageId) throw new Error('no user message yet');
      const editComposer = aui.thread
        .message({ id: firstUserMessageId })
        .composer();
      editComposer.beginEdit();
      editComposer.setText('revised question');
      await editComposer.send();
    };
    sendFirst = async () => {
      composer.setText('first question');
      await composer.send();
    };
    return null;
  }
  const initialTree: ChatTree = { ...serverTree };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={initialTree}
        onTreeRefresh={async () =>
          ({ tree: serverTree, notModified: false, etag: null }) as never
        }
      >
        <ComposerProbe />
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );
  // Fire without awaiting: the never-closing stream keeps the SDK active
  // so send() cannot settle. The wire tree turns terminal immediately,
  // the next poll (~1s) starts the terminal pass and its 1s stop grace.
  await act(async () => {
    await sendFirst!();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1400));
  });
  // Race the pass: edit the user message mid-grace. The edit POST hangs,
  // so the run never arms and the supersede guard cannot see it.
  let domMidEdit = '';
  await act(async () => {
    void editFirst!().catch(() => undefined);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await act(async () => {
    domMidEdit = container.textContent ?? '';
  });
  // Let the pass complete: grace expiry, stop, export, canonical import.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 3500));
  });
  // The edit must have applied visibly before the pass completed —
  // otherwise the test proves nothing about the race.
  expect(domMidEdit).toContain('revised question');
  // And it must survive the terminal import: pre-fix, the import
  // replaced the whole host array with the canonical pre-edit path and
  // erased it (chat-thread:452 on run 46935547519).
  expect(container.textContent).toContain('revised question');
  // Stop-assassination regression (F6 carry-over): the terminal pass DID
  // reach its stop step mid-edit, but `chat.stop()` must not have fired —
  // it aborts the SDK's pending message preparations, which would have
  // aborted this POST's threaded signal and killed the edit into
  // status:error. The in-flight submission guard is the only reason the
  // edit survived to be released here.
  expect(editPostInit).toBeDefined();
  expect(editPostInit?.signal).toBeDefined();
  expect(editPostInit?.signal?.aborted).toBe(false);
  releaseEditPost!();
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
}, 15000);

it('waits for wire acknowledgement when an armed stream errors before its first frame', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let sendPrompt: (() => Promise<void>) | undefined;
  let treeFetches = 0;
  let submittedUserId = userId;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId: string;
        parentMessageId: string | null;
        text: string;
        effort: 'high' | 'max';
      };
      expect(request).toMatchObject({
        parentMessageId: null,
        text: 'recover after stream startup failure',
      });
      submittedUserId = request.userMessageId;
      return Response.json(
        {
          chatId,
          userMessageId: submittedUserId,
          assistantMessageId: assistantId,
          runId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/events')) {
      return Response.json(
        { error: { code: 'AI_INTERNAL', message: 'stream startup failed' } },
        { status: 400 },
      );
    }
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  function ComposerProbe() {
    const aui = useAui();
    const composer = aui.thread.composer();
    sendPrompt = async () => {
      composer.setText('recover after stream startup failure');
      await composer.send();
    };
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={{ ...serverTree }}
        onTreeRefresh={async () => {
          treeFetches += 1;
          return { tree: serverTree, notModified: false, etag: null } as never;
        }}
      >
        <ComposerProbe />
        <RuntimeProofControls />
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );
  await act(async () => {
    void sendPrompt!().catch(() => undefined);
  });
  await vi.waitFor(
    () => {
      expect(
        fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
      ).toBe(true);
    },
    { timeout: 2_000 },
  );
  await vi.waitFor(
    () => {
      expect(
        container.querySelector('[data-testid="runtime-is-running"]')
          ?.textContent,
      ).toBe('false');
    },
    { timeout: 2_000 },
  );

  // The first poll still sees the pre-commit tree. Because the run is armed
  // but unattested, that tree is stale and must not terminal-reconcile.
  await vi.waitFor(
    () => {
      expect(treeFetches).toBeGreaterThan(0);
    },
    { timeout: 2_500 },
  );

  serverTree = {
    ...serverTree,
    messages: [
      {
        id: submittedUserId,
        role: 'user',
        parentId: null,
        text: 'recover after stream startup failure',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: submittedUserId,
        runId,
        text: 'Recovered canonical answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  await vi.waitFor(
    () => {
      expect(container.textContent).toContain('Recovered canonical answer');
    },
    { timeout: 3_000 },
  );
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
}, 10000);

it('keeps server-created regenerate siblings in the public runtime repository without reloading', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const firstAssistantId = '33333333-3333-4333-8333-333333333333';
  const siblingAssistantId = '55555555-5555-4555-8555-555555555555';
  const firstRunId = '44444444-4444-4444-8444-444444444444';
  const secondRunId = '66666666-6666-4666-8666-666666666666';
  const initialTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let serverTree: ChatTree = initialTree;
  const messagesByRun = new Map<
    string,
    { userMessageId: string; assistantMessageId: string; text: string }
  >();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId: string;
        parentMessageId: string | null;
        text: string;
      };
      expect(request).toMatchObject({
        parentMessageId: null,
        text: 'Question',
      });
      serverTree = {
        ...serverTree,
        messages: [
          {
            id: request.userMessageId,
            role: 'user',
            parentId: null,
            text: request.text,
            effort: 'high',
            createdAt: '2026-11-11T00:00:00.000Z',
          },
          {
            id: firstAssistantId,
            role: 'assistant',
            parentId: request.userMessageId,
            runId: firstRunId,
            text: 'First answer',
            status: 'completed',
            reasoningSummary: null,
            reasoningDurationMs: null,
            feedback: null,
            operations: [],
            createdAt: '2026-11-11T00:00:01.000Z',
          },
        ],
        viewedLeafId: firstAssistantId,
        updatedAt: '2026-11-11T00:00:01.000Z',
      };
      messagesByRun.set(firstRunId, {
        userMessageId: request.userMessageId,
        assistantMessageId: firstAssistantId,
        text: 'First answer',
      });
      return Response.json(
        {
          chatId,
          userMessageId: request.userMessageId,
          assistantMessageId: firstAssistantId,
          runId: firstRunId,
        },
        { status: 201 },
      );
    }
    if (
      path.endsWith(`/messages/${firstAssistantId}/regenerate`) &&
      init?.method === 'POST'
    ) {
      serverTree = {
        ...serverTree,
        messages: [
          ...serverTree.messages,
          {
            id: siblingAssistantId,
            role: 'assistant',
            parentId: userIdFromTree(serverTree),
            runId: secondRunId,
            text: 'Second answer',
            status: 'completed',
            reasoningSummary: null,
            reasoningDurationMs: null,
            feedback: null,
            operations: [],
            createdAt: '2026-11-11T00:00:02.000Z',
          },
        ],
        viewedLeafId: siblingAssistantId,
        updatedAt: '2026-11-11T00:00:02.000Z',
      };
      const parentId = userIdFromTree(serverTree);
      messagesByRun.set(secondRunId, {
        userMessageId: parentId,
        assistantMessageId: siblingAssistantId,
        text: 'Second answer',
      });
      return Response.json(
        {
          chatId,
          userMessageId: parentId,
          assistantMessageId: siblingAssistantId,
          runId: secondRunId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/events')) {
      const runId = path.includes(secondRunId) ? secondRunId : firstRunId;
      const current = messagesByRun.get(runId)!;
      const frames = [
        {
          version: 1,
          type: 'start',
          runId,
          messageId: current.assistantMessageId,
        },
        { version: 1, type: 'text-start', runId, id: `attempt-${runId}` },
        {
          version: 1,
          type: 'text-delta',
          runId,
          id: `attempt-${runId}`,
          delta: current.text,
        },
        { version: 1, type: 'text-end', runId, id: `attempt-${runId}` },
        { version: 1, type: 'status', runId, status: 'completed' },
        { version: 1, type: 'finish', runId },
      ];
      return new Response(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      );
    }
    if (path.endsWith('/viewed-leaf') && init?.method === 'PUT')
      return new Response(null, { status: 204 });
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  let sendPrompt: (() => Promise<void>) | undefined;
  let reloadAssistant: (() => Promise<void>) | undefined;
  let exportMessages: (() => string[]) | undefined;
  function RuntimeProbe() {
    const aui = useAui();
    const composer = aui.thread.composer();
    sendPrompt = async () => {
      composer.setText('Question');
      await composer.send();
    };
    reloadAssistant = async () => {
      await aui.thread.message({ id: firstAssistantId }).reload();
    };
    exportMessages = () =>
      aui.thread.export().messages.map(({ message }) => message.id);
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={initialTree}
      >
        <RuntimeProbe />
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );

  await act(async () => {
    await sendPrompt!();
  });
  expect(container.textContent).toContain('First answer');
  await act(async () => {
    await reloadAssistant!();
  });

  expect(
    fetch.mock.calls.some(([input]) =>
      String(input).endsWith(`/messages/${firstAssistantId}/regenerate`),
    ),
  ).toBe(true);
  const createdUserId = serverTree.messages.find(
    (message) => message.role === 'user',
  )?.id;
  expect(createdUserId).toBeTruthy();
  expect(exportMessages!().sort()).toEqual(
    [createdUserId, firstAssistantId, siblingAssistantId].sort(),
  );
  expect(container.textContent).toContain('Second answer');
  const previousBranchButton = container.querySelector<HTMLButtonElement>(
    '[aria-label="Previous answer"]',
  );
  expect(previousBranchButton).not.toBeNull();
  expect(container.querySelector('[aria-label="Next answer"]')).not.toBeNull();
  expect(previousBranchButton?.parentElement?.textContent).toBe(
    'Previous2Next',
  );
  await act(async () => previousBranchButton?.click());
  expect(container.textContent).toContain('First answer');
  expect(
    fetch.mock.calls.some(
      ([input, init]) =>
        String(input).endsWith('/viewed-leaf') && init?.method === 'PUT',
    ),
  ).toBe(true);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function userIdFromTree(tree: ChatTree): string {
  const user = tree.messages.find((message) => message.role === 'user');
  if (!user) throw new Error('Server user message is missing');
  return user.id;
}

it('resumes a nonterminal snapshot prefix with suffix text and measured reasoning in the external runtime', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const attemptId = '55555555-5555-4555-8555-555555555555';
  const frames = [
    { type: 'snapshot-reset', version: 1, reason: 'cursor-gap' },
    {
      type: 'snapshot-start',
      version: 1,
      reset: true,
      snapshot: {
        runId,
        messageId: assistantId,
        attemptId,
        generation: 1,
        revision: 3,
        eventId: '1:1783814400000-0',
        status: 'running',
        errorCode: null,
        reasoningDurationMs: 17,
      },
      partCount: 2,
      operationCount: 0,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 0,
      chunkIndex: 0,
      partType: 'reasoning',
      id: 'attempt-2-reasoning',
      text: 'Measured reasoning summary',
      final: true,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 1,
      chunkIndex: 0,
      partType: 'text',
      id: 'attempt-2-text',
      text: 'Recovered prefix',
      final: true,
    },
    { type: 'snapshot-end', version: 1, partCount: 2, operationCount: 0 },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: 'attempt-2-text',
      delta: ' with suffix',
    },
    { version: 1, type: 'text-end', runId, id: 'attempt-2-text' },
    { version: 1, type: 'status', runId, status: 'completed' },
    { version: 1, type: 'finish', runId },
  ];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void init;
    if (String(input).endsWith('/events'))
      return new Response(
        frames
          .map(
            (frame) =>
              `id: 1:1783814400000-0\ndata: ${JSON.stringify(frame)}\n\n`,
          )
          .join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      );
    return Response.json({
      ...tree,
      messages: tree.messages.map((message) =>
        message.role === 'assistant'
          ? {
              ...message,
              text: 'Recovered prefix with suffix',
              status: 'completed',
              reasoningSummary: 'Measured reasoning summary',
              reasoningDurationMs: 17,
            }
          : message,
      ),
    });
  });
  vi.stubGlobal('fetch', fetch);
  const tree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'baseline runtime proof prompt',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId,
        text: '',
        status: 'running',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  function FixtureRoute() {
    const [loadedTree, setLoadedTree] = useState<ChatTree>();
    const [, setRunId] = useState<string>();
    const [, setStop] = useState<(() => Promise<void>) | undefined>();
    useEffect(() => {
      void Promise.resolve().then(() => setLoadedTree(tree));
    }, []);
    if (!loadedTree) return <main role="status">Loading chat</main>;
    return (
      <main>
        <ChatRuntime
          actorScope="tenant-1:user-1"
          chatId={chatId}
          tree={loadedTree}
          onRunId={(value) => setRunId(value)}
          onStopReady={(stop) => setStop(() => stop)}
        >
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages>
              {() => <ProofMessage />}
            </ThreadPrimitive.Messages>
          </ThreadPrimitive.Root>
        </ChatRuntime>
      </main>
    );
  }
  await act(async () => {
    root.render(<FixtureRoute />);
    await Promise.resolve();
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(fetch).toHaveBeenCalled();
  const request = fetch.mock.calls.find(([input]) =>
    String(input).endsWith('/events'),
  );
  expect(
    fetch.mock.calls.filter(([input]) => String(input).endsWith('/events')),
  ).toHaveLength(1);
  expect(
    new Headers(request?.[1]?.headers).get('x-lexon-stream-recovery'),
  ).toBe('snapshot');
  const answer = container.querySelector(`[data-message-id="${assistantId}"]`);
  expect(answer?.getAttribute('data-text-content')).toBe(
    'Recovered prefix with suffix',
  );
  expect(answer?.getAttribute('data-reasoning-content')).toBe(
    'Measured reasoning summary',
  );
  expect(answer?.getAttribute('data-reasoning-duration-ms')).toBe('17');
  expect(
    answer?.querySelector('[data-testid="reasoning-duration-label"]')
      ?.textContent,
  ).toBe('17 ms');

  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('keeps a live ChatRuntime when its parent recreates callback props', async () => {
  const tree: ChatTree = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let renders = 0;
  function Parent() {
    renders += 1;
    const [, setStop] = useState<(() => Promise<void>) | undefined>();
    return (
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={tree.id}
        tree={tree}
        onRunId={(runId) => {
          void runId;
        }}
        onStopReady={(stop) => setStop(() => stop)}
      >
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>
    );
  }
  const container = document.createElement('div');
  const root = createRoot(container);

  await act(async () => root.render(<Parent />));

  expect(renders).toBeLessThan(4);
  await act(async () => root.unmount());
});

it('shows a safe alert when persisting a public branch selection fails', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const rootUserId = '22222222-2222-4222-8222-222222222222';
  const firstAssistantId = '33333333-3333-4333-8333-333333333333';
  const selectedAssistantId = '44444444-4444-4444-8444-444444444444';
  let rejectBranchWrite: ((response: Response) => void) | undefined;
  let resolveBranchWriteStarted: (() => void) | undefined;
  const branchWriteStarted = new Promise<void>((resolve) => {
    resolveBranchWriteStarted = resolve;
  });
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/viewed-leaf')) {
      resolveBranchWriteStarted?.();
      return new Promise<Response>((resolve) => {
        rejectBranchWrite = resolve;
      });
    }
    throw new Error('Unexpected request during branch selection proof');
  });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal('fetch', fetch);
  const tree: ChatTree = {
    id: chatId,
    title: 'Branch persistence proof',
    messages: [
      {
        id: rootUserId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      ...[
        [firstAssistantId, 'First answer'],
        [selectedAssistantId, 'Selected answer'],
      ].map(([id, text], index) => ({
        id: id!,
        role: 'assistant' as const,
        parentId: rootUserId,
        runId: `55555555-5555-4555-8555-55555555555${index}`,
        text: text!,
        status: 'completed' as const,
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: `2026-11-11T00:00:0${index + 1}.000Z`,
      })),
    ],
    viewedLeafId: selectedAssistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={chatId} tree={tree}>
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    );
  });
  const previous = container.querySelector<HTMLButtonElement>(
    '[aria-label="Previous answer"]',
  );
  if (!previous) throw new Error('The previous branch control is missing.');
  await act(async () => previous.click());
  await branchWriteStarted;
  await act(async () => {
    rejectBranchWrite?.(
      Response.json(
        { error: { code: 'AI_PROVIDER_UNAVAILABLE', message: 'Safe error' } },
        { status: 503 },
      ),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Could not save this branch selection',
  );
  expect(container.textContent).not.toContain('Safe error');
  await act(async () => root.unmount());
  vi.stubGlobal('fetch', originalFetch);
});

it('keeps the public runtime on the canonical selected path after nonroot edit, root edit, and send', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const rootUserId = '22222222-2222-4222-8222-222222222222';
  const rootAssistantId = '33333333-3333-4333-8333-333333333333';
  let branchUserId: string | undefined;
  let branchAssistantId: string | undefined;
  let branchSiblingId: string | undefined;
  const initialTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: rootUserId,
        role: 'user',
        parentId: null,
        text: 'Root question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: rootAssistantId,
        role: 'assistant',
        parentId: rootUserId,
        runId: '77777777-7777-4777-8777-777777777777',
        text: 'Root answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: rootAssistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  let serverTree = initialTree;
  let mutationNumber = 0;
  const pendingRuns = new Map<string, { assistantId: string; text: string }>();
  const addAssistant = (userId: string, text: string) => {
    mutationNumber += 1;
    const suffix = String(mutationNumber).padStart(12, '0');
    const assistantId = `aaaaaaaa-aaaa-4aaa-8aaa-${suffix}`;
    const runId = `bbbbbbbb-bbbb-4bbb-8bbb-${suffix}`;
    const timestamp = `2026-11-11T00:00:0${mutationNumber + 4}.000Z`;
    serverTree = {
      ...serverTree,
      messages: [
        ...serverTree.messages,
        {
          id: assistantId,
          role: 'assistant',
          parentId: userId,
          runId,
          text,
          status: 'completed',
          reasoningSummary: null,
          reasoningDurationMs: null,
          feedback: null,
          operations: [],
          createdAt: timestamp,
        },
      ],
      viewedLeafId: assistantId,
      updatedAt: timestamp,
    };
    pendingRuns.set(runId, { assistantId, text });
    return { assistantId, runId };
  };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/viewed-leaf') && init?.method === 'PUT') {
      const { leafId } = JSON.parse(String(init.body)) as { leafId: string };
      serverTree = { ...serverTree, viewedLeafId: leafId };
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/regenerate') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as { messageId: string };
      const source = serverTree.messages.find(
        (message) => message.id === request.messageId,
      );
      if (!source || source.role !== 'assistant' || !source.parentId)
        throw new Error('Regeneration source is missing');
      const result = addAssistant(source.parentId, 'Sibling answer');
      branchSiblingId = result.assistantId;
      return Response.json(
        {
          chatId,
          userMessageId: source.parentId,
          assistantMessageId: result.assistantId,
          runId: result.runId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/edit') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        messageId: string;
        newMessageId: string;
        text: string;
      };
      const source = serverTree.messages.find(
        (message) => message.id === request.messageId,
      );
      if (!source || source.role !== 'user')
        throw new Error('Edit source is missing');
      serverTree = {
        ...serverTree,
        messages: [
          ...serverTree.messages,
          {
            id: request.newMessageId,
            role: 'user',
            parentId: source.parentId,
            text: request.text,
            effort: 'high',
            createdAt: '2026-11-11T00:00:10.000Z',
          },
        ],
      };
      const result = addAssistant(
        request.newMessageId,
        request.messageId === rootUserId
          ? 'Edited root answer'
          : 'Edited branch answer',
      );
      return Response.json(
        {
          chatId,
          userMessageId: request.newMessageId,
          assistantMessageId: result.assistantId,
          runId: result.runId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId: string;
        parentMessageId: string | null;
        text: string;
      };
      serverTree = {
        ...serverTree,
        messages: [
          ...serverTree.messages,
          {
            id: request.userMessageId,
            role: 'user',
            parentId: request.parentMessageId,
            text: request.text,
            effort: 'high',
            createdAt: '2026-11-11T00:00:20.000Z',
          },
        ],
      };
      if (request.text === 'Branch question')
        branchUserId = request.userMessageId;
      const result = addAssistant(
        request.userMessageId,
        request.text === 'Branch question' ? 'Branch answer' : 'Final answer',
      );
      if (request.text === 'Branch question')
        branchAssistantId = result.assistantId;
      return Response.json(
        {
          chatId,
          userMessageId: request.userMessageId,
          assistantMessageId: result.assistantId,
          runId: result.runId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/events')) {
      const runId = path.split('/').at(-2)!;
      const current = pendingRuns.get(runId);
      if (!current) throw new Error('Run fixture is missing');
      const frames = [
        { version: 1, type: 'start', runId, messageId: current.assistantId },
        { version: 1, type: 'text-start', runId, id: `text-${runId}` },
        {
          version: 1,
          type: 'text-delta',
          runId,
          id: `text-${runId}`,
          delta: current.text,
        },
        { version: 1, type: 'text-end', runId, id: `text-${runId}` },
        { version: 1, type: 'status', runId, status: 'completed' },
        { version: 1, type: 'finish', runId },
      ];
      return new Response(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      );
    }
    return Response.json(serverTree);
  });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal('fetch', fetch);
  const controls: {
    sendBranch?: () => Promise<void>;
    regenerate?: () => Promise<void>;
    editBranch?: () => Promise<void>;
    editRoot?: () => Promise<void>;
    send?: () => Promise<void>;
  } = {};
  function RuntimeControls() {
    const aui = useAui();
    const messages = useAuiState((state) => state.thread.messages);
    controls.sendBranch = async () => {
      const composer = aui.thread.composer();
      composer.setText('Branch question');
      await composer.send();
    };
    controls.regenerate = async () => {
      const lastAssistant = [...messages]
        .reverse()
        .find((message) => message.role === 'assistant');
      if (!lastAssistant) throw new Error('A branch answer is required');
      await aui.thread.message({ id: lastAssistant.id }).reload();
    };
    controls.editBranch = async () => {
      if (!branchUserId) throw new Error('A branch user message is required');
      const composer = aui.thread.message({ id: branchUserId }).composer();
      composer.beginEdit();
      composer.setText('Edited branch prompt');
      await composer.send();
    };
    controls.editRoot = async () => {
      const composer = aui.thread.message({ id: rootUserId }).composer();
      composer.beginEdit();
      composer.setText('Edited root prompt');
      await composer.send();
    };
    controls.send = async () => {
      const composer = aui.thread.composer();
      composer.setText('Final question');
      await composer.send();
    };
    return <output>{messages.length}</output>;
  }
  const container = document.createElement('div');
  let root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <ChatRuntime
          actorScope="tenant-1:user-1"
          chatId={chatId}
          tree={initialTree}
        >
          <RuntimeControls />
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages>
              {() => <ProofMessage />}
            </ThreadPrimitive.Messages>
          </ThreadPrimitive.Root>
        </ChatRuntime>,
      );
    });
    await act(async () => controls.sendBranch?.());
    await act(async () => controls.regenerate?.());
    const previousBranch = container.querySelector<HTMLButtonElement>(
      '[aria-label="Previous answer"]',
    );
    expect(previousBranch?.disabled).toBe(false);
    await act(async () => previousBranch?.click());
    expect(serverTree.viewedLeafId).toBe(branchAssistantId);
    expect(
      serverTree.messages.some((message) => message.id === branchSiblingId),
    ).toBe(true);
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => {
      root.render(
        <ChatRuntime
          actorScope="tenant-1:user-1"
          chatId={chatId}
          tree={serverTree}
        >
          <RuntimeControls />
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages>
              {() => <ProofMessage />}
            </ThreadPrimitive.Messages>
          </ThreadPrimitive.Root>
        </ChatRuntime>,
      );
    });
    await act(async () => controls.editBranch?.());
    await act(async () => controls.editRoot?.());
    await act(async () => controls.send?.());

    const byId = new Map(
      serverTree.messages.map((message) => [message.id, message]),
    );
    const path = [];
    let current = byId.get(serverTree.viewedLeafId!);
    while (current) {
      path.unshift(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    const expected = path.map(({ id, role, parentId }) => ({
      id,
      role,
      parentId,
    }));
    const visible = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-id][data-role]'),
      (article) => ({
        id: article.dataset.messageId,
        role: article.dataset.role,
      }),
    );
    expect(visible).toEqual(expected.map(({ id, role }) => ({ id, role })));
  } finally {
    await act(async () => root.unmount());
    vi.stubGlobal('fetch', originalFetch);
  }
});

it('shows the empty placeholder in both public runtime and SDK state before direct resume', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const response = new Response(
    [
      {
        version: 1,
        type: 'snapshot-start',
        reset: true,
        snapshot: {
          runId,
          messageId: assistantId,
          attemptId: null,
          generation: null,
          revision: 0,
          eventId: null,
          status: 'completed',
          errorCode: null,
          reasoningDurationMs: null,
        },
        partCount: 0,
        operationCount: 0,
      },
      { version: 1, type: 'snapshot-end', partCount: 0, operationCount: 0 },
    ]
      .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
      .join(''),
    {
      headers: {
        'content-type': 'text/event-stream',
        'x-lexon-stream-recovery-result': 'snapshot',
      },
    },
  );
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void input;
    void init;
    return response.clone();
  });
  const transport = new LexonChatTransport({
    baseUrl: '/api',
    chatId,
    actorScope: 'tenant-1:user-1',
    getSelectedLeafId: () => assistantId,
    initialRunId: runId,
    fetch,
  });
  const userMessage: ChatUIMessage = {
    id: userId,
    role: 'user',
    parts: [{ type: 'text', text: 'Question' }],
  };
  const assistantMessage: ChatUIMessage = {
    id: assistantId,
    role: 'assistant',
    parts: [],
    metadata: { status: 'running', errorCode: null, reasoningDurationMs: null },
  };
  const repository = {
    headId: assistantId,
    messages: [
      { parentId: null, message: userMessage },
      { parentId: userId, message: assistantMessage },
    ],
  };
  let sdkMessageIds: string[] = [];
  let publicThreadMessageIds: string[] = [];
  let resume: (() => Promise<void>) | undefined;

  function Probe() {
    const chat = useChat<ChatUIMessage>({
      id: chatId,
      resume: false,
      transport,
    });
    const runtime = useAISDKRuntime<ChatUIMessage>(chat, {
      messageRepository: repository,
    });
    sdkMessageIds = chat.messages.map((message) => message.id);
    publicThreadMessageIds = runtime.thread
      .getState()
      .messages.map((message) => message.id);
    resume = chat.resumeStream;
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    );
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));

  expect(publicThreadMessageIds).toContain(assistantId);
  expect(sdkMessageIds).toContain(assistantId);
  expect(
    container
      .querySelector(`[data-message-id="${assistantId}"]`)
      ?.getAttribute('data-part-state'),
  ).toBe('[]');
  await act(async () => resume?.());
  expect(fetch).toHaveBeenCalledTimes(1);
  const options = fetch.mock.calls[0]?.[1];
  expect(new Headers(options?.headers).get('x-lexon-stream-recovery')).toBe(
    'snapshot',
  );

  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('replaces a partial answer when replay starts with the same message ID', async () => {
  let chatMessages: readonly UIMessage[] = [];
  let runtime: ReturnType<typeof useAISDKRuntime> | undefined;
  const transport: ChatTransport<UIMessage> = {
    resumeStreamIsReplay: true,
    sendMessages: async () => new ReadableStream<UIMessageChunk>(),
    reconnectToStream: async () =>
      new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: 'start', messageId: 'answer-a' });
          controller.enqueue({ type: 'text-start', id: 'attempt-2' });
          controller.enqueue({
            type: 'text-delta',
            id: 'attempt-2',
            delta: 'Complete answer',
          });
          controller.enqueue({ type: 'text-end', id: 'attempt-2' });
          controller.enqueue({ type: 'reasoning-start', id: 'reasoning-2' });
          controller.enqueue({
            type: 'reasoning-delta',
            id: 'reasoning-2',
            delta: 'New reasoning',
          });
          controller.enqueue({ type: 'reasoning-end', id: 'reasoning-2' });
          controller.enqueue({
            type: 'message-metadata',
            messageMetadata: { reasoningDurationMs: 31 },
          });
          controller.enqueue({ type: 'finish', finishReason: 'stop' });
          controller.close();
        },
      }),
  };
  let resume: (() => Promise<void>) | undefined;

  function Probe() {
    const chat = useChat({
      id: 'chat-replay',
      resume: false,
      transport,
      messages: [
        {
          id: 'answer-a',
          role: 'assistant',
          parts: [{ type: 'text', text: 'Stale partial answer' }],
          metadata: { reasoningDurationMs: null },
        },
      ],
    });
    chatMessages = chat.messages;
    resume = chat.resumeStream;
    runtime = useAISDKRuntime(chat);
    return <AssistantRuntimeProvider runtime={runtime} />;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  await act(async () => resume!());

  expect(chatMessages).toHaveLength(1);
  expect(chatMessages[0]?.id).toBe('answer-a');
  expect(
    chatMessages[0]?.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(''),
  ).toBe('Complete answer');
  expect(
    chatMessages[0]?.parts
      .filter((part) => part.type === 'reasoning')
      .map((part) => part.text)
      .join(''),
  ).toBe('New reasoning');
  expect(chatMessages[0]?.metadata).toMatchObject({ reasoningDurationMs: 31 });
  expect(runtime!.thread.getState().messages).toHaveLength(1);
  expect(
    runtime!.thread
      .getState()
      .messages[0]?.content.filter(
        (part) => part.type === 'text' || part.type === 'reasoning',
      )
      .map((part) => part.text)
      .join(''),
  ).toBe('Complete answerNew reasoning');

  await act(async () => root.unmount());
});

it('continues a nonterminal snapshot text part with later deltas from the same attempt', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const attemptId = '55555555-5555-4555-8555-555555555555';
  const partId = 'attempt-1-text-1';
  const frames = [
    {
      type: 'snapshot-start',
      version: 1,
      reset: true,
      snapshot: {
        runId,
        messageId: assistantId,
        attemptId,
        generation: 1,
        revision: 3,
        eventId: '1:1783814400000-0',
        status: 'running',
        errorCode: null,
        reasoningDurationMs: 23,
      },
      partCount: 2,
      operationCount: 0,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 0,
      chunkIndex: 0,
      partType: 'reasoning',
      id: 'attempt-1-reasoning',
      text: 'Measured reasoning',
      final: true,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 1,
      chunkIndex: 0,
      partType: 'text',
      id: partId,
      text: 'Partial answer',
      final: true,
    },
    { type: 'snapshot-end', version: 1, partCount: 2, operationCount: 0 },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: partId,
      delta: ' and continuation',
    },
    { version: 1, type: 'text-end', runId, id: partId },
    { version: 1, type: 'status', runId, status: 'completed' },
    { version: 1, type: 'finish', runId },
  ];
  const fetch = vi.fn(
    async () =>
      new Response(
        frames
          .map(
            (frame, index) =>
              `id: 1:1783814400000-${index}\ndata: ${JSON.stringify(frame)}\n\n`,
          )
          .join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      ),
  );
  const transport = new LexonChatTransport({
    baseUrl: '/api',
    chatId,
    actorScope: 'tenant-1:user-1',
    initialRunId: runId,
    getSelectedLeafId: () => assistantId,
    fetch,
  });
  let chatMessages: readonly UIMessage[] = [];
  let runtime: ReturnType<typeof useAISDKRuntime> | undefined;
  let resume: (() => Promise<void>) | undefined;
  let sdkError: Error | undefined;

  function Probe() {
    const chat = useChat<ChatUIMessage>({
      id: chatId,
      resume: false,
      transport,
      messages: [{ id: assistantId, role: 'assistant', parts: [] }],
      onError: (error) => {
        sdkError = error;
      },
    });
    chatMessages = chat.messages;
    resume = chat.resumeStream;
    runtime = useAISDKRuntime(chat);
    return <AssistantRuntimeProvider runtime={runtime} />;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  await act(async () => resume?.());

  expect(sdkError).toBeUndefined();
  const parts = chatMessages.find(
    (message) => message.id === assistantId,
  )?.parts;
  expect(parts).toContainEqual(
    expect.objectContaining({
      type: 'text',
      text: 'Partial answer and continuation',
      state: 'done',
    }),
  );
  expect(parts).toContainEqual(
    expect.objectContaining({
      type: 'reasoning',
      text: 'Measured reasoning',
      state: 'done',
    }),
  );
  expect(
    chatMessages.find((message) => message.id === assistantId)?.metadata,
  ).toMatchObject({ reasoningDurationMs: 23 });
  await act(async () => root.unmount());
});

it('clears failed attempt text and measured reasoning when a real reset-step starts replacement output', async () => {
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const frames = [
    { version: 1, type: 'start', runId, messageId: assistantId },
    { version: 2, type: 'reasoning-start', runId, id: 'attempt-1-reasoning' },
    {
      version: 2,
      type: 'reasoning-delta',
      runId,
      id: 'attempt-1-reasoning',
      delta: 'Old reasoning',
    },
    {
      version: 2,
      type: 'reasoning-end',
      runId,
      id: 'attempt-1-reasoning',
      durationMs: 41,
    },
    { version: 1, type: 'text-start', runId, id: 'attempt-1-text' },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: 'attempt-1-text',
      delta: 'Old answer',
    },
    { version: 1, type: 'reset-step', runId },
    { version: 1, type: 'start-step', runId },
    { version: 2, type: 'reasoning-start', runId, id: 'attempt-2-reasoning' },
    {
      version: 2,
      type: 'reasoning-delta',
      runId,
      id: 'attempt-2-reasoning',
      delta: 'New reasoning',
    },
    {
      version: 2,
      type: 'reasoning-end',
      runId,
      id: 'attempt-2-reasoning',
      durationMs: 17,
    },
    { version: 1, type: 'text-start', runId, id: 'attempt-2-text' },
    {
      version: 1,
      type: 'text-delta',
      runId,
      id: 'attempt-2-text',
      delta: 'New answer',
    },
    { version: 1, type: 'text-end', runId, id: 'attempt-2-text' },
    { version: 1, type: 'status', runId, status: 'completed' },
    { version: 1, type: 'finish', runId },
  ];
  let responseController:
    ReadableStreamDefaultController<Uint8Array> | undefined;
  const responseBody = new ReadableStream<Uint8Array>({
    start(controller) {
      responseController = controller;
    },
  });
  const fetch = vi.fn(
    async () =>
      new Response(responseBody, {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'incremental',
        },
      }),
  );
  const transport = new LexonChatTransport({
    baseUrl: '/api',
    chatId: '11111111-1111-4111-8111-111111111111',
    actorScope: 'tenant-1:user-1',
    initialRunId: runId,
    getSelectedLeafId: () => assistantId,
    fetch,
  });
  let chatMessages: readonly UIMessage[] = [];
  let resume: (() => Promise<void>) | undefined;
  let sdkError: Error | undefined;

  function Probe() {
    const chat = useChat<ChatUIMessage>({
      id: 'chat-reset-step',
      resume: false,
      transport,
      messages: [
        {
          id: assistantId,
          role: 'assistant',
          parts: [
            { type: 'text', text: 'Old answer' },
            { type: 'reasoning', text: 'Old reasoning' },
          ],
          metadata: { reasoningDurationMs: 41 },
        },
      ],
      onError: (error) => {
        sdkError = error;
      },
    });
    chatMessages = chat.messages;
    resume = chat.resumeStream;
    return <AssistantRuntimeProvider runtime={useAISDKRuntime(chat)} />;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  const sendFrames = (selected: typeof frames) => {
    for (const frame of selected)
      responseController!.enqueue(
        new TextEncoder().encode(
          `id: 1:1783814400000-${frames.indexOf(frame)}\ndata: ${JSON.stringify(frame)}\n\n`,
        ),
      );
  };
  let resumePromise: Promise<void> | undefined;
  await act(async () => {
    resumePromise = resume?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    sendFrames(frames.slice(0, 7));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  const resetState = chatMessages.find(
    (candidate) => candidate.id === assistantId,
  );
  expect(resetState?.parts.filter((part) => part.type === 'text')).toEqual([]);
  expect(resetState?.parts.filter((part) => part.type === 'reasoning')).toEqual(
    [],
  );
  expect(resetState?.metadata).toMatchObject({ reasoningDurationMs: null });

  await act(async () => {
    sendFrames(frames.slice(7));
    responseController!.close();
    await resumePromise;
  });

  expect(sdkError).toBeUndefined();
  const message = chatMessages.find(
    (candidate) => candidate.id === assistantId,
  );
  expect(
    message?.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(''),
  ).toBe('New answer');
  expect(
    message?.parts
      .filter((part) => part.type === 'reasoning')
      .map((part) => part.text)
      .join(''),
  ).toBe('New reasoning');
  expect(message?.metadata).toMatchObject({ reasoningDurationMs: 17 });
  await act(async () => root.unmount());
});

it('replaces an earlier PostgreSQL snapshot when a newer snapshot arrives on the same run', async () => {
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  const snapshot = (
    attemptId: string,
    revision: number,
    eventId: string,
    status: string,
    duration: number,
    text: string,
    reasoning: string,
  ) => [
    {
      type: 'snapshot-start',
      version: 1,
      reset: true,
      snapshot: {
        runId,
        messageId: assistantId,
        attemptId,
        generation: 1,
        revision,
        eventId,
        status,
        errorCode: null,
        reasoningDurationMs: duration,
      },
      partCount: 2,
      operationCount: 0,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 0,
      chunkIndex: 0,
      partType: 'reasoning',
      id: `${attemptId}-reasoning`,
      text: reasoning,
      final: true,
    },
    {
      type: 'snapshot-part',
      version: 1,
      partIndex: 1,
      chunkIndex: 0,
      partType: 'text',
      id: `${attemptId}-text`,
      text,
      final: true,
    },
    { type: 'snapshot-end', version: 1, partCount: 2, operationCount: 0 },
  ];
  const frames = [
    ...snapshot(
      '55555555-5555-4555-8555-555555555555',
      3,
      '1783814400000-2',
      'running',
      41,
      'Stale prefix',
      'Old reasoning',
    ),
    ...snapshot(
      '66666666-6666-4666-8666-666666666666',
      4,
      '1783814400000-5',
      'completed',
      17,
      'Current answer',
      'Current reasoning',
    ),
  ];
  const fetch = vi.fn(
    async () =>
      new Response(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        {
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        },
      ),
  );
  const transport = new LexonChatTransport({
    baseUrl: '/api',
    chatId: '11111111-1111-4111-8111-111111111111',
    actorScope: 'tenant-1:user-1',
    initialRunId: runId,
    getSelectedLeafId: () => assistantId,
    fetch,
  });
  let chatMessages: readonly UIMessage[] = [];
  let resume: (() => Promise<void>) | undefined;
  let sdkError: Error | undefined;
  function Probe() {
    const chat = useChat<ChatUIMessage>({
      id: 'chat-two-snapshots',
      resume: false,
      transport,
      messages: [{ id: assistantId, role: 'assistant', parts: [] }],
      onError: (error) => {
        sdkError = error;
      },
    });
    chatMessages = chat.messages;
    resume = chat.resumeStream;
    return <AssistantRuntimeProvider runtime={useAISDKRuntime(chat)} />;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  await act(async () => resume?.());

  expect(sdkError).toBeUndefined();
  const message = chatMessages.find(
    (candidate) => candidate.id === assistantId,
  );
  expect(
    message?.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(''),
  ).toBe('Current answer');
  expect(
    message?.parts
      .filter((part) => part.type === 'reasoning')
      .map((part) => part.text)
      .join(''),
  ).toBe('Current reasoning');
  expect(message?.metadata).toMatchObject({ reasoningDurationMs: 17 });
  await act(async () => root.unmount());
});

it('repairs a streamed regenerate sibling parented to the previous answer', () => {
  const userSiblingA = '11111111-1111-4111-8111-111111111111';
  const userSiblingB = '22222222-2222-4222-8222-222222222222';
  const answerA = '33333333-3333-4333-8333-333333333333';
  const answerB = '44444444-4444-4444-8444-444444444444';
  const tree: ChatTree = {
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Runtime proof',
    messages: [
      {
        id: userSiblingA,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: userSiblingB,
        role: 'user',
        parentId: null,
        text: 'Question v2',
        effort: 'high',
        createdAt: '2026-11-11T00:00:01.000Z',
      },
      {
        id: answerA,
        role: 'assistant',
        parentId: userSiblingB,
        runId: '66666666-6666-4666-8666-666666666666',
        text: 'Answer A',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:02.000Z',
      },
      {
        id: answerB,
        role: 'assistant',
        parentId: userSiblingB,
        runId: '77777777-7777-4777-8777-777777777777',
        text: 'Answer B',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:03.000Z',
      },
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:03.000Z',
  };
  // The raced streamed repository: the regenerate landed as a child of the
  // previous answer instead of a sibling under the user turn (the CI flake's
  // flat user→assistant→assistant signature).
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userSiblingB, role: 'user', content: 'Question v2' },
      },
      {
        parentId: userSiblingB,
        message: { id: answerA, role: 'assistant', content: 'Answer A' },
      },
      {
        parentId: answerA,
        message: { id: answerB, role: 'assistant', content: 'Answer B' },
      },
    ],
    { headId: answerB },
  );

  const reconciled = reconcileCanonicalTerminalMessages(repository, tree);
  const entry = reconciled.messages.find(
    ({ message }) => message.id === answerB,
  );
  expect(entry?.parentId).toBe(userSiblingB);
});

it('replaces streamed citation data with canonical metadata in the terminal reconcile', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '22222222-2222-4222-8222-222222222222';
  const documentId = '33333333-3333-4333-8333-333333333333';
  const versionId = '44444444-4444-4444-8444-444444444444';
  const projectId = '55555555-5555-4555-8555-555555555555';
  const streamedCitation = {
    citationId: 'run-1:1',
    chunkRef: { documentVersionId: versionId, chunkIndex: 0 },
    quote: 'The indemnification ceiling survives termination.',
    status: 'verified' as const,
    tier: 1 as const,
    ocrLowConfidence: false,
    anchor: { pageStart: 1, pageEnd: 1 },
    position: 7,
  };
  const canonicalCitation = {
    ...streamedCitation,
    document: {
      documentId,
      projectId,
      title: 'canonical-citation.pdf',
    },
  };
  const tree: ChatTree = {
    id: '66666666-6666-4666-8666-666666666666',
    title: 'Citation reconcile proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: 'run-1',
        text: 'Answer with a citation',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        citations: [canonicalCitation],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'Question' },
      },
      {
        parentId: userId,
        message: {
          id: assistantId,
          role: 'assistant',
          content: [
            { type: 'text', text: 'Answer with a citation' },
            {
              type: 'data',
              name: 'citation',
              id: 'run-1:1',
              data: streamedCitation,
            },
          ],
        },
      },
    ],
    { headId: assistantId },
  );

  const reconciled = reconcileCanonicalTerminalMessages(repository, tree);
  const assistant = reconciled.messages.find(
    ({ message }) => message.id === assistantId,
  )?.message;
  const citations = assistant?.content.filter(
    (part) => part.type === 'data' && part.name === 'citation',
  );
  expect(citations).toHaveLength(1);
  expect(citations?.[0]).toMatchObject({
    type: 'data',
    name: 'citation',
    data: {
      citationId: 'run-1:1',
      document: {
        documentId,
        projectId,
        title: 'canonical-citation.pdf',
      },
    },
  });
});

it('replaces streamed subagent progress with canonical activity in the terminal reconcile', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '22222222-2222-4222-8222-222222222222';
  const delegationId = '33333333-3333-4333-8333-333333333333';
  const operationId = '44444444-4444-4444-8444-444444444444';
  const childRunId = '55555555-5555-4555-8555-555555555555';
  const parentRunId = '66666666-6666-4666-8666-666666666666';
  const live = {
    v: 1 as const,
    delegationId,
    operationId,
    childRunId,
    parentRunId,
    title: 'Compare termination clauses',
    effort: 'quick' as const,
    model: 'openai/gpt-6-luna',
    status: 'running' as const,
    activity: 'Searching documents…' as const,
    stepCount: 2,
    outcomeSummary: null,
  };
  const canonicalActivity = {
    ...live,
    status: 'completed' as const,
    activity: 'Completed' as const,
    stepCount: 3,
    durationMs: 4200,
    task: 'Compare the termination clauses and report material differences.',
    brief: 'The termination clauses differ materially.',
    documentIds: null,
  };
  const tree: ChatTree = {
    id: '77777777-7777-4777-8777-777777777777',
    title: 'Subagent reconcile proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: parentRunId,
        text: 'Answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        subagentActivity: [canonicalActivity],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'Question' },
      },
      {
        parentId: userId,
        message: {
          id: assistantId,
          role: 'assistant',
          content: [
            { type: 'text', text: 'Answer' },
            {
              type: 'data',
              name: 'subagent',
              id: delegationId,
              data: live,
            },
          ],
        },
      },
    ],
    { headId: assistantId },
  );

  const reconciled = reconcileCanonicalTerminalMessages(repository, tree);
  const assistant = reconciled.messages.find(
    ({ message }) => message.id === assistantId,
  )?.message;
  const parts = assistant?.content.filter(
    (part) => part.type === 'data' && part.name === 'subagent',
  );
  expect(parts).toHaveLength(1);
  expect(parts?.[0]).toMatchObject({
    type: 'data',
    name: 'subagent',
    id: delegationId,
    data: {
      status: 'completed',
      activity: 'Completed',
      task: canonicalActivity.task,
      brief: canonicalActivity.brief,
    },
  });
});

it('preserves live subagent progress when canonical terminal activity is not persisted yet', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '22222222-2222-4222-8222-222222222222';
  const delegationId = '33333333-3333-4333-8333-333333333333';
  const operationId = '44444444-4444-4444-8444-444444444444';
  const childRunId = '55555555-5555-4555-8555-555555555555';
  const parentRunId = '66666666-6666-4666-8666-666666666666';
  const live = {
    v: 1 as const,
    delegationId,
    operationId,
    childRunId,
    parentRunId,
    title: 'Compare termination clauses',
    effort: 'quick' as const,
    model: 'openai/gpt-6-luna',
    status: 'running' as const,
    activity: 'Searching documents…' as const,
    stepCount: 2,
    outcomeSummary: null,
  };
  const tree: ChatTree = {
    id: '77777777-7777-4777-8777-777777777777',
    title: 'Subagent eventual reconcile proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: parentRunId,
        text: 'Answer',
        status: 'cancelled',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'Question' },
      },
      {
        parentId: userId,
        message: {
          id: assistantId,
          role: 'assistant',
          content: [
            { type: 'text', text: 'Answer' },
            {
              type: 'data',
              name: 'subagent',
              id: delegationId,
              data: live,
            },
          ],
        },
      },
    ],
    { headId: assistantId },
  );

  const reconciled = reconcileCanonicalTerminalMessages(repository, tree);
  const assistant = reconciled.messages.find(
    ({ message }) => message.id === assistantId,
  )?.message;
  const parts = assistant?.content.filter(
    (part) => part.type === 'data' && part.name === 'subagent',
  );
  expect(parts).toHaveLength(1);
  expect(parts?.[0]).toMatchObject({
    type: 'data',
    name: 'subagent',
    id: delegationId,
    data: { status: 'running', activity: 'Searching documents…' },
  });
});

it('rebuilds canonical search and web activity missing from the stream in the terminal reconcile', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '22222222-2222-4222-8222-222222222222';
  const runId = '33333333-3333-4333-8333-333333333333';
  const searchOperationId = '44444444-4444-4444-8444-444444444444';
  const webOperationId = '55555555-5555-4555-8555-555555555555';
  const searchActivity = {
    operationId: searchOperationId,
    scopeLabel: 'all_accessible' as const,
    matchCount: 2,
    coverage: null,
    armStats: { lexical: 2 },
    errorCategory: null,
    queryText: 'indemnification ceiling',
    interpretation: null,
  };
  const webActivity = {
    operationId: webOperationId,
    v: 1 as const,
    query: 'uu pdp pasal 26 sanksi',
    results: [
      {
        url: 'https://peraturan.go.id/e2e-uu-27-2022',
        title: 'UU No. 27 Tahun 2022',
      },
    ],
    errorKind: null,
    state: 'done' as const,
  };
  const tree: ChatTree = {
    id: '66666666-6666-4666-8666-666666666666',
    title: 'Activity reconcile proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Question',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId,
        text: 'Answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        searchActivity: [searchActivity],
        webActivity: [webActivity],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'Question' },
      },
      {
        parentId: userId,
        message: {
          id: assistantId,
          role: 'assistant',
          content: [
            { type: 'text', text: 'Answer' },
            {
              type: 'data',
              name: 'search-activity',
              id: searchOperationId,
              data: { ...searchActivity, queryText: 'stale streamed query' },
            },
            {
              type: 'data',
              name: 'web-search',
              id: webOperationId,
              data: { ...webActivity, results: [], state: 'started' },
            },
          ],
        },
      },
    ],
    { headId: assistantId },
  );

  const reconciled = reconcileCanonicalTerminalMessages(repository, tree);
  const assistant = reconciled.messages.find(
    ({ message }) => message.id === assistantId,
  )?.message;
  const searchParts = assistant?.content.filter(
    (part) => part.type === 'data' && part.name === 'search-activity',
  );
  const webParts = assistant?.content.filter(
    (part) => part.type === 'data' && part.name === 'web-search',
  );
  expect(searchParts).toHaveLength(1);
  expect(searchParts?.[0]).toMatchObject({
    type: 'data',
    name: 'search-activity',
    id: searchOperationId,
    data: searchActivity,
  });
  expect(webParts).toHaveLength(1);
  expect(webParts?.[0]).toMatchObject({
    type: 'data',
    name: 'web-search',
    id: webOperationId,
    data: webActivity,
  });
});

it('keeps the tree poll loop enabled while the last fetched tree attests an active run (chat-thread:376, run 46866817680)', () => {
  // RED for the CI flake: the transport's terminal frame cleared the run
  // id and the SDK settled while the canonical tree still attested the
  // regenerate run — keying `enabled` only on those signals killed the
  // loop before the terminal tree was ever fetched, so
  // reconcileCanonicalTerminalMessages never ran and the streamed flat
  // parentage stayed ('1 / 2' could never render).
  const onTreeRefresh = () => Promise.resolve();
  expect(
    isTreePollEnabled({
      onTreeRefresh,
      serverActiveRunId: undefined,
      wireRunAttested: true,
      status: 'ready',
    }),
  ).toBe(true);
  // All three legs silent: the loop must stop.
  expect(
    isTreePollEnabled({
      onTreeRefresh,
      serverActiveRunId: undefined,
      wireRunAttested: false,
      status: 'ready',
    }),
  ).toBe(false);
  // The existing legs still hold independently.
  expect(
    isTreePollEnabled({
      onTreeRefresh,
      serverActiveRunId: 'run-1',
      wireRunAttested: false,
      status: 'ready',
    }),
  ).toBe(true);
  expect(
    isTreePollEnabled({
      onTreeRefresh,
      serverActiveRunId: undefined,
      wireRunAttested: false,
      status: 'streaming',
    }),
  ).toBe(true);
});

it('appends a canonical terminal assistant the export never merged (chat-thread flake 8/9)', () => {
  // The CI recurrence at chat-thread.spec.ts:363: the terminal reconcile
  // exports the repository before the finished regenerate is merged into
  // the flat list, so neither the export nor visibleMessagesBeforeStop
  // carries it — but the canonical tree does.
  const userId = '11111111-1111-4111-8111-111111111111';
  const answerA = '22222222-2222-4222-8222-222222222222';
  const answerB = '33333333-3333-4333-8333-333333333333';
  const answerC = '44444444-4444-4444-8444-444444444444';
  const tree: ChatTree = {
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'revise this clause',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: answerA,
        role: 'assistant',
        parentId: userId,
        runId: '66666666-6666-4666-8666-666666666666',
        text: 'Answer A',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
      {
        id: answerB,
        role: 'assistant',
        parentId: userId,
        runId: '77777777-7777-4777-8777-777777777777',
        text: 'Answer B',
        status: 'completed',
        reasoningSummary: 'Reviewed',
        reasoningDurationMs: 1200,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:02.000Z',
      },
      // A still-running sibling stays out: only terminal entries append.
      {
        id: answerC,
        role: 'assistant',
        parentId: userId,
        runId: '88888888-8888-4888-8888-888888888888',
        text: '',
        status: 'running',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:03.000Z',
      },
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:03.000Z',
  };
  // The raced export: the finished regenerate B was never merged, so the
  // repository ends at the previous answer A.
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'revise this clause' },
      },
      {
        parentId: userId,
        message: { id: answerA, role: 'assistant', content: 'Answer A' },
      },
    ],
    { headId: answerA },
  );

  const reconciled = reconcileCanonicalTerminalMessages(
    repository,
    tree,
    answerB,
    [],
  );
  const appended = reconciled.messages.find(
    ({ message }) => message.id === answerB,
  );
  expect(appended?.parentId).toBe(userId);
  expect(
    reconciled.messages.find(({ message }) => message.id === answerC),
  ).toBeUndefined();
  expect(reconciled.headId).toBe(answerB);
});

it('orders siblings canonically when the stream landed the new answer before the old one', () => {
  // The CI recurrence at chat-thread.spec.ts:496: aui's reload() drops the
  // previous answer from the flat list during regenerate, the stream lands
  // the new sibling under the user turn first, and the canonical reconcile
  // re-appends the old one after it — children order [new, old] — so the
  // selected new answer renders '1 / 2' instead of '2 / 2'.
  const userId = '11111111-1111-4111-8111-111111111111';
  const answerA = '22222222-2222-4222-8222-222222222222';
  const answerB = '33333333-3333-4333-8333-333333333333';
  const tree: ChatTree = {
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'revise this clause',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: answerA,
        role: 'assistant',
        parentId: userId,
        runId: '66666666-6666-4666-8666-666666666666',
        text: 'Answer A',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
      {
        id: answerB,
        role: 'assistant',
        parentId: userId,
        runId: '77777777-7777-4777-8777-777777777777',
        text: 'Answer B',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:02.000Z',
      },
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:02.000Z',
  };
  // The raced repository: the stream appended the new sibling first and the
  // old one was re-added after it — entry order [u2, a2b, a2a].
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'revise this clause' },
      },
      {
        parentId: userId,
        message: { id: answerB, role: 'assistant', content: 'Answer B' },
      },
      {
        parentId: userId,
        message: { id: answerA, role: 'assistant', content: 'Answer A' },
      },
    ],
    { headId: answerB },
  );

  const reconciled = reconcileCanonicalTerminalMessages(
    repository,
    tree,
    undefined,
    [],
  );
  expect(reconciled.messages.map((entry) => entry.message.id)).toEqual([
    userId,
    answerA,
    answerB,
  ]);
  expect(reconciled.headId).toBe(answerB);
});

it('reparents the streamed regenerate answer under the user turn while the run is still active', () => {
  const userId = '22222222-2222-4222-8222-222222222222';
  const answerA = '33333333-3333-4333-8333-333333333333';
  const answerB = '44444444-4444-4444-8444-444444444444';
  // The raced streamed repository: the regenerate landed as a child of the
  // previous answer instead of a sibling under the user turn — the flat
  // chain a live user sees until the terminal reconcile repaints.
  const repository = ExportedMessageRepository.fromBranchableArray(
    [
      {
        parentId: null,
        message: { id: userId, role: 'user', content: 'Question' },
      },
      {
        parentId: userId,
        message: { id: answerA, role: 'assistant', content: 'Answer A' },
      },
      {
        parentId: answerA,
        message: { id: answerB, role: 'assistant', content: 'Answer B' },
      },
    ],
    { headId: answerB },
  );
  const activeRun: Extract<ChatMessage, { role: 'assistant' }> = {
    id: answerB,
    role: 'assistant',
    parentId: userId,
    runId: '66666666-6666-4666-8666-666666666666',
    text: '',
    status: 'running',
    reasoningSummary: null,
    reasoningDurationMs: null,
    feedback: null,
    operations: [],
    createdAt: '2026-11-11T00:00:02.000Z',
  };

  const repaired = repairActiveRunParentage(repository, activeRun);
  const entry = repaired.messages.find(({ message }) => message.id === answerB);
  expect(entry?.parentId).toBe(userId);
  // Untouched entries keep their identity, and the head is preserved.
  expect(repaired.headId).toBe(answerB);
  expect(repaired.messages.find(({ message }) => message.id === answerA)).toBe(
    repository.messages.find(({ message }) => message.id === answerA),
  );
});

{
  const userId = '11111111-1111-4111-8111-111111111111';
  const answerA = '22222222-2222-4222-8222-222222222222';
  const answerB = '33333333-3333-4333-8333-333333333333';
  // Server-selected leaf after the regenerate: POST .../regenerate creates
  // a new assistant sibling, selected — the canonical viewedLeaf.
  const tree: ChatTree = {
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'revise this clause',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: answerA,
        role: 'assistant',
        parentId: userId,
        runId: '66666666-6666-4666-8666-666666666666',
        text: 'Answer A',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
      {
        id: answerB,
        role: 'assistant',
        parentId: userId,
        runId: '77777777-7777-4777-8777-777777777777',
        text: 'Answer B',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:02.000Z',
      },
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:02.000Z',
  };
  const repoWith = (
    entries: Array<{ parentId: string | null; id: string }>,
    headId: string,
  ) =>
    ExportedMessageRepository.fromBranchableArray(
      entries.map(({ parentId, id }) => ({
        parentId,
        message: {
          id,
          role: parentId === null ? ('user' as const) : ('assistant' as const),
          content: id,
        },
      })),
      { headId },
    );

  it('lands on the canonical viewedLeaf when the UI leaf still points at the old answer', () => {
    // Race order 1: the UI never switched — the repo still ends at the old
    // answer. The server already selected the regenerated sibling; the
    // repository head must not win over the canonical viewedLeaf.
    const repository = repoWith(
      [
        { parentId: null, id: userId },
        { parentId: userId, id: answerA },
      ],
      answerA,
    );
    const reconciled = reconcileCanonicalTerminalMessages(
      repository,
      tree,
      undefined,
      [],
    );
    expect(reconciled.headId).toBe(answerB);
  });

  it('lands on the canonical viewedLeaf when the UI already auto-switched to the new sibling', () => {
    // Race order 2: the seeded assistant entry switched the leaf before the
    // terminal snapshot — the reconcile must agree with the server's leaf.
    const repository = repoWith(
      [
        { parentId: null, id: userId },
        { parentId: userId, id: answerA },
        { parentId: userId, id: answerB },
      ],
      answerB,
    );
    const reconciled = reconcileCanonicalTerminalMessages(
      repository,
      tree,
      undefined,
      [],
    );
    expect(reconciled.headId).toBe(answerB);
  });

  it('keeps the branch the user explicitly selected during the run', () => {
    // The only case the repository head is honoured: the user navigated to
    // the old branch while the run was in flight — their choice is kept.
    const repository = repoWith(
      [
        { parentId: null, id: userId },
        { parentId: userId, id: answerA },
        { parentId: userId, id: answerB },
      ],
      answerA,
    );
    const reconciled = reconcileCanonicalTerminalMessages(
      repository,
      tree,
      answerA,
      [],
    );
    expect(reconciled.headId).toBe(answerA);
  });
}

it('cancels the server-committed regenerate when stop aborts the mutation fetch after commit', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const answerId = '33333333-3333-4333-8333-333333333333';
  const orphanId = '55555555-5555-4555-8555-555555555555';
  const runId = '44444444-4444-4444-8444-444444444444';
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'original prompt',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: answerId,
        role: 'assistant',
        parentId: userId,
        runId: '66666666-6666-4666-8666-666666666666',
        text: 'original answer',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: null,
        feedback: null,
        operations: [],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: answerId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  let regenerate: (() => Promise<void>) | undefined;
  const cancelCalls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (
      path.endsWith(`/messages/${answerId}/regenerate`) &&
      init?.method === 'POST'
    ) {
      const request = JSON.parse(String(init.body)) as { requestId: string };
      // The server commits the regenerate sibling and its active run
      // synchronously — carrying the mutation's requestId — but the response
      // is delayed past the client abort.
      serverTree = {
        ...serverTree,
        messages: [
          ...serverTree.messages,
          {
            id: orphanId,
            role: 'assistant',
            parentId: userId,
            runId,
            requestId: request.requestId,
            text: '',
            status: 'running',
            reasoningSummary: null,
            reasoningDurationMs: null,
            feedback: null,
            operations: [],
            createdAt: '2026-11-11T00:00:02.000Z',
          },
        ],
        viewedLeafId: orphanId,
        updatedAt: '2026-11-11T00:00:02.000Z',
      };
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        );
      });
    }
    if (path.endsWith(`/runs/${runId}/cancel`)) {
      cancelCalls.push(String(init?.method));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/events'))
      return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'snapshot',
        },
      });
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  function RegenerateProbe() {
    const aui = useAui();
    regenerate = async () => {
      await aui.thread.message({ id: answerId }).reload();
    };
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={{ ...serverTree }}
        onTreeRefresh={async () =>
          ({ tree: serverTree, notModified: false, etag: null }) as never
        }
      >
        <RegenerateProbe />
        <Thread displayName="Ada" />
      </ChatRuntime>,
    ),
  );
  await act(async () => {
    void regenerate!().catch(() => {});
  });
  await vi.waitFor(
    () => {
      expect(
        fetch.mock.calls.some(
          ([input, init]) =>
            String(input).endsWith(`/messages/${answerId}/regenerate`) &&
            init?.method === 'POST',
        ),
      ).toBe(true);
    },
    { timeout: 4_000 },
  );
  await act(async () => Promise.resolve());
  const stopButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Stop generating"]',
  );
  if (!stopButton)
    throw new Error('The composer Stop control is missing mid-submission.');
  await act(async () => {
    stopButton.click();
    await Promise.resolve();
  });
  // The aborted regenerate's run is committed server-side: the reconcile
  // must cancel it through the existing cancel path, matched on the
  // regenerate requestId exposed in the tree, instead of adopting it.
  await vi.waitFor(
    () => {
      expect(cancelCalls).toContain('POST');
    },
    { timeout: 5_000 },
  );
  expect(
    fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
  ).toBe(false);
});

it('cancels the server-committed run when stop aborts the submission fetch after commit', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const runId = '44444444-4444-4444-8444-444444444444';
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [],
    viewedLeafId: null,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  };
  let sendPrompt: (() => Promise<void>) | undefined;
  const cancelCalls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/messages') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as {
        userMessageId: string;
        parentMessageId: string | null;
        text: string;
        effort: 'high' | 'max';
      };
      // The server commits the user message and the active run
      // synchronously, but the response is delayed past the client abort —
      // the fetch dies before the client can learn the run id.
      serverTree = {
        ...serverTree,
        messages: [
          {
            id: request.userMessageId,
            role: 'user',
            parentId: request.parentMessageId,
            text: request.text,
            effort: request.effort,
            createdAt: '2026-11-11T00:00:00.000Z',
          },
          {
            id: assistantId,
            role: 'assistant',
            parentId: request.userMessageId,
            runId,
            text: '',
            status: 'running',
            reasoningSummary: null,
            reasoningDurationMs: null,
            feedback: null,
            operations: [],
            createdAt: '2026-11-11T00:00:01.000Z',
          },
        ],
        viewedLeafId: assistantId,
        updatedAt: '2026-11-11T00:00:01.000Z',
      };
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        );
      });
    }
    if (path.endsWith(`/runs/${runId}/cancel`)) {
      cancelCalls.push(String(init?.method));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/events'))
      return new Response(new ReadableStream<Uint8Array>({ start() {} }), {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'snapshot',
        },
      });
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  function ComposerProbe() {
    const aui = useAui();
    const composer = aui.thread.composer();
    sendPrompt = async () => {
      composer.setText('commit window prompt');
      await composer.send();
    };
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={{ ...serverTree }}
        onTreeRefresh={async () =>
          ({ tree: serverTree, notModified: false, etag: null }) as never
        }
      >
        <ComposerProbe />
        <Thread displayName="Ada" />
      </ChatRuntime>,
    ),
  );
  await act(async () => {
    void sendPrompt!().catch(() => {});
  });
  // The server committed; the submission fetch is still in flight.
  await vi.waitFor(
    () => {
      expect(
        fetch.mock.calls.some(
          ([input, init]) =>
            String(input).endsWith('/messages') && init?.method === 'POST',
        ),
      ).toBe(true);
    },
    { timeout: 4_000 },
  );
  await act(async () => Promise.resolve());
  const stopButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Stop generating"]',
  );
  if (!stopButton)
    throw new Error('The composer Stop control is missing mid-submission.');
  await act(async () => {
    stopButton.click();
    await Promise.resolve();
  });
  // The aborted submission's run is committed server-side: the reconcile
  // must cancel it through the existing cancel path instead of adopting it.
  await vi.waitFor(
    () => {
      expect(cancelCalls).toContain('POST');
    },
    { timeout: 5_000 },
  );
  // The orphaned run is never adopted: no stream may open for it.
  expect(
    fetch.mock.calls.some(([input]) => String(input).endsWith('/events')),
  ).toBe(false);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('keeps the user branch selection when a pre-click poll response imports after the click', async () => {
  // Task 0d — chat-thread.spec.ts:522 CI race (run 47174210038): the urgent
  // refresh poll was issued BEFORE the user's Previous-branch click, so its
  // response can never reflect the selection; the terminal pass treated the
  // stale canonical viewedLeaf as authoritative and the import clobbered the
  // click back to the newer branch 50 ms later. The viewed-leaf write below
  // never lands in the tree during the test — exactly the race condition.
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const answerA = '33333333-3333-4333-8333-333333333333';
  const answerB = '55555555-5555-4555-8555-555555555555';
  const runB = '66666666-6666-4666-8666-666666666666';
  const assistantMessage = (
    id: string,
    runId: string,
    text: string,
    status: 'running' | 'completed',
    createdAt: string,
  ) => ({
    id,
    role: 'assistant' as const,
    parentId: userId,
    runId,
    text,
    status,
    reasoningSummary: null,
    reasoningDurationMs: null,
    feedback: null,
    operations: [],
    createdAt,
  });
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'revise this clause',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      assistantMessage(
        answerA,
        '77777777-7777-4777-8777-777777777777',
        'Answer A',
        'completed',
        '2026-11-11T00:00:01.000Z',
      ),
      assistantMessage(
        answerB,
        runB,
        'Answer B',
        'running',
        '2026-11-11T00:00:02.000Z',
      ),
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:02.000Z',
  };
  // The resumed run settles cleanly: the SDK leaves streaming, the branch
  // controls enable — while the canonical tree still calls the run active,
  // so the poll loop stays enabled for the terminal pass below.
  const streamResponse = () => {
    const frames = [
      { version: 1, type: 'start', runId: runB, messageId: answerB },
      { version: 1, type: 'text-start', runId: runB, id: `attempt-${runB}` },
      {
        version: 1,
        type: 'text-delta',
        runId: runB,
        id: `attempt-${runB}`,
        delta: 'Answer B',
      },
      { version: 1, type: 'text-end', runId: runB, id: `attempt-${runB}` },
      { version: 1, type: 'status', runId: runB, status: 'completed' },
      { version: 1, type: 'finish', runId: runB },
    ];
    return new Response(
      frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
      {
        headers: {
          'content-type': 'text/event-stream',
          'x-lexon-stream-recovery-result': 'snapshot',
        },
      },
    );
  };
  const selectionWrites: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/viewed-leaf') && init?.method === 'PUT') {
      // The write is accepted but never applied to the tree during the test:
      // the GET the terminal pass evaluates was processed before the write,
      // so no echo ever confirms the user's selection.
      const { leafId } = JSON.parse(String(init.body)) as { leafId: string };
      selectionWrites.push(leafId);
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/events')) return streamResponse();
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={{ ...serverTree }}
        onTreeRefresh={async () =>
          ({ tree: serverTree, notModified: false, etag: null }) as never
        }
      >
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );
  // The wire carries an active run, so the poll loop is enabled; the stream
  // settles the SDK while the canonical tree still calls the run active.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
  });
  // The user picks the older branch while the write is in flight.
  const previousBranch = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Previous answer"]',
  );
  if (!previousBranch)
    throw new Error('The Previous answer control is missing.');
  if (previousBranch.disabled)
    throw new Error('The Previous answer control is still disabled.');
  await act(async () => {
    previousBranch.click();
    await Promise.resolve();
  });
  await vi.waitFor(
    () => {
      expect(selectionWrites).toContain(answerA);
    },
    { timeout: 3_000 },
  );
  expect(container.textContent).toContain('Answer A');
  // The run terminalizes server-side; the next poll's terminal pass evaluates
  // a tree whose viewedLeaf is still the regenerate sibling.
  serverTree = {
    ...serverTree,
    messages: serverTree.messages.map((message) =>
      message.id === answerB
        ? { ...message, status: 'completed' as const, text: 'Answer B' }
        : message,
    ),
    updatedAt: '2026-11-11T00:00:03.000Z',
  };
  // The terminal pass runs on the next poll; a focus event triggers one
  // immediately instead of waiting out the 5 s calm cadence.
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 2500));
  });
  // The selection must survive the import: pre-fix, the reconcile fell back
  // to the stale canonical leaf and the branch picker snapped back to B.
  expect(container.textContent).toContain('Answer A');
  expect(container.textContent).not.toContain('Answer B');
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
}, 15000);

it('surfaces the regenerate answer after a user branch selection', async () => {
  // Task 0d regression for the other half of the design: a protected user
  // selection must never block the mutation's own leaf. The user selects
  // branch A (the write lands, echoes confirm), regenerates A, and the new
  // sibling — auto-selected server-side — must become the visible head.
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const answerA = '33333333-3333-4333-8333-333333333333';
  const answerB = '55555555-5555-4555-8555-555555555555';
  const siblingId = '77777777-7777-4777-8777-777777777777';
  const siblingRunId = '88888888-8888-4888-8888-888888888888';
  const assistantMessage = (
    id: string,
    runId: string,
    text: string,
    status: 'running' | 'completed',
    createdAt: string,
  ) => ({
    id,
    role: 'assistant' as const,
    parentId: userId,
    runId,
    text,
    status,
    reasoningSummary: null,
    reasoningDurationMs: null,
    feedback: null,
    operations: [],
    createdAt,
  });
  let serverTree: ChatTree = {
    id: chatId,
    title: 'Runtime proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'revise this clause',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      assistantMessage(
        answerA,
        '99999999-9999-4999-8999-999999999999',
        'Answer A',
        'completed',
        '2026-11-11T00:00:01.000Z',
      ),
      assistantMessage(
        answerB,
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'Answer B',
        'completed',
        '2026-11-11T00:00:02.000Z',
      ),
    ],
    viewedLeafId: answerB,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:02.000Z',
  };
  const streamResponse = () =>
    new Response(new ReadableStream<Uint8Array>({ start() {} }), {
      headers: {
        'content-type': 'text/event-stream',
        'x-lexon-stream-recovery-result': 'snapshot',
      },
    });
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/viewed-leaf') && init?.method === 'PUT') {
      // The write lands normally: later echoes confirm the selection.
      const { leafId } = JSON.parse(String(init.body)) as { leafId: string };
      serverTree = { ...serverTree, viewedLeafId: leafId };
      return new Response(null, { status: 204 });
    }
    if (
      path.endsWith(`/messages/${answerA}/regenerate`) &&
      init?.method === 'POST'
    ) {
      serverTree = {
        ...serverTree,
        messages: [
          ...serverTree.messages,
          assistantMessage(
            siblingId,
            siblingRunId,
            '',
            'running',
            '2026-11-11T00:00:03.000Z',
          ),
        ],
        viewedLeafId: siblingId,
        updatedAt: '2026-11-11T00:00:03.000Z',
      };
      return Response.json(
        {
          chatId,
          userMessageId: userId,
          assistantMessageId: siblingId,
          runId: siblingRunId,
        },
        { status: 201 },
      );
    }
    if (path.endsWith('/events')) return streamResponse();
    return Response.json(serverTree);
  });
  vi.stubGlobal('fetch', fetch);
  let regenerateA: (() => Promise<void>) | undefined;
  function MutationProbe() {
    const aui = useAui();
    regenerateA = async () => {
      await aui.thread.message({ id: answerA }).reload();
    };
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ChatRuntime
        actorScope="tenant-1:user-1"
        chatId={chatId}
        tree={{ ...serverTree }}
        onTreeRefresh={async () =>
          ({ tree: serverTree, notModified: false, etag: null }) as never
        }
      >
        <MutationProbe />
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Messages>
            {() => <ProofMessage />}
          </ThreadPrimitive.Messages>
        </ThreadPrimitive.Root>
      </ChatRuntime>,
    ),
  );
  // The user selects branch A; the write lands and echoes confirm.
  const previousBranch = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Previous answer"]',
  );
  if (!previousBranch)
    throw new Error('The Previous answer control is missing.');
  await act(async () => {
    previousBranch.click();
    await Promise.resolve();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(container.textContent).toContain('Answer A');
  // Regenerating the selected answer must surface the new sibling even though
  // the selection lifecycle protected branch A a moment ago.
  await act(async () => {
    void regenerateA!().catch(() => undefined);
  });
  // The regenerate stream never closes in this harness; give the terminal
  // pass time to evaluate the canonical auto-selected leaf.
  serverTree = {
    ...serverTree,
    messages: serverTree.messages.map((message) =>
      message.id === siblingId
        ? { ...message, status: 'completed' as const, text: 'Answer A2' }
        : message,
    ),
    updatedAt: '2026-11-11T00:00:04.000Z',
  };
  await vi.waitFor(
    () => {
      expect(container.textContent).toContain('Answer A2');
    },
    { timeout: 8_000, interval: 200 },
  );
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
}, 15000);

it('hydrates skill activity rows from the canonical tree after reload', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const tree: ChatTree = {
    id: chatId,
    title: 'Skill activity proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Can we terminate the lease early?',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: '44444444-4444-4444-8444-444444444444',
        text: 'Early termination depends on the lease covenants and evidence.',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: 8_000,
        feedback: null,
        operations: [],
        skillActivity: [
          {
            operationId: '55555555-5555-4555-8555-555555555555',
            v: 1,
            skillName: 'lease-termination-firm',
            scope: 'organization',
            errorKind: null,
            state: 'done',
          },
          {
            operationId: '66666666-6666-4666-8666-666666666666',
            v: 1,
            skillName: 'lease-termination-firm',
            path: 'references/termination-checklist.md',
            errorKind: null,
            state: 'done',
          },
        ],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={chatId} tree={tree}>
        <Thread displayName="Ayu" />
      </ChatRuntime>,
    );
  });
  await act(async () => Promise.resolve());
  expect(container.textContent).toContain(
    'Loaded skill: lease-termination-firm',
  );
  expect(container.textContent).toContain(
    'Read reference: termination-checklist.md',
  );
  expect(container.textContent).not.toContain('Ensure the tenant receives');
  await act(async () => root.unmount());
});

it('keeps skill plumbing out of answer text and generic tool rows', async () => {
  const chatId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const assistantId = '33333333-3333-4333-8333-333333333333';
  const secretBody = 'SECRET SKILL BODY THAT MUST NOT RENDER';
  const secretReference = 'SECRET REFERENCE TEXT THAT MUST NOT RENDER';
  const tree: ChatTree = {
    id: chatId,
    title: 'Skill plumbing proof',
    messages: [
      {
        id: userId,
        role: 'user',
        parentId: null,
        text: 'Can we terminate the lease early?',
        effort: 'high',
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      {
        id: assistantId,
        role: 'assistant',
        parentId: userId,
        runId: '44444444-4444-4444-8444-444444444444',
        text: 'Loaded skill: lease-termination-firm\n\nEarly termination depends on the lease.',
        status: 'completed',
        reasoningSummary: null,
        reasoningDurationMs: 8_000,
        feedback: null,
        operations: [
          {
            operationId: '55555555-5555-4555-8555-555555555555',
            kind: 'approval',
            status: 'completed',
            approvalRequired: false,
            snapshotHash: 'a'.repeat(64),
            expiresAt: null,
            decidedAt: '2026-11-11T00:00:01.000Z',
            toolName: 'load_skill',
            input: { name: 'lease-termination-firm' },
            output: { body: secretBody },
          },
          {
            operationId: '66666666-6666-4666-8666-666666666666',
            kind: 'approval',
            status: 'completed',
            approvalRequired: false,
            snapshotHash: 'b'.repeat(64),
            expiresAt: null,
            decidedAt: '2026-11-11T00:00:01.000Z',
            toolName: 'read_skill_reference',
            input: {
              name: 'lease-termination-firm',
              path: 'references/termination-checklist.md',
            },
            output: { text: secretReference },
          },
        ],
        skillActivity: [
          {
            operationId: '55555555-5555-4555-8555-555555555555',
            v: 1,
            skillName: 'lease-termination-firm',
            scope: 'organization',
            errorKind: null,
            state: 'done',
          },
          {
            operationId: '66666666-6666-4666-8666-666666666666',
            v: 1,
            skillName: 'lease-termination-firm',
            path: 'references/termination-checklist.md',
            errorKind: null,
            state: 'done',
          },
        ],
        createdAt: '2026-11-11T00:00:01.000Z',
      },
    ],
    viewedLeafId: assistantId,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:01.000Z',
  };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ChatRuntime actorScope="tenant-1:user-1" chatId={chatId} tree={tree}>
        <Thread displayName="Ayu" />
      </ChatRuntime>,
    );
  });
  await act(async () => Promise.resolve());

  expect(container.querySelectorAll('[data-skill-activity]')).toHaveLength(2);
  expect(container.querySelectorAll('[data-slot="tool-row"]')).toHaveLength(0);
  // Exactly one visible "Loaded skill" occurrence: the compact activity row.
  // A copy inside the answer text is plumbing and must be stripped.
  expect(container.textContent?.match(/Loaded skill/g) ?? []).toHaveLength(1);
  expect(container.textContent).toContain(
    'Early termination depends on the lease.',
  );

  for (const row of Array.from(
    container.querySelectorAll<HTMLButtonElement>('[data-skill-activity]'),
  )) {
    await act(async () => row.click());
  }
  expect(container.textContent).not.toContain(secretBody);
  expect(container.textContent).not.toContain(secretReference);
  expect(container.textContent).not.toContain('{"body"');
  await act(async () => root.unmount());
});
