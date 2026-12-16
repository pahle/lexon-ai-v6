import { ThreadPrimitive, useAui } from '@assistant-ui/react';
import type { ChatDetail } from '@lexon/contracts';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatRuntime } from '../src/components/chat/chat-runtime.js';
import { createChatClient } from '../src/lib/chat-client.js';
import { render } from './render.js';

const chatId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const assistantId = '33333333-3333-4333-8333-333333333333';
const runId = '44444444-4444-4444-8444-444444444444';
const active = {
  id: chatId,
  title: 'Poll',
  access: 'owner',
  messages: [
    {
      id: userId,
      role: 'user',
      parentId: null,
      text: 'Q',
      effort: 'high',
      createdAt: '2026-11-11T00:00:00.000Z',
    },
    {
      id: assistantId,
      role: 'assistant',
      parentId: userId,
      runId,
      text: 'Partial',
      status: 'running',
      reasoningSummary: null,
      reasoningDurationMs: null,
      feedback: null,
      operations: [],
      createdAt: '2026-11-11T00:00:01.000Z',
    },
  ],
  viewedLeafId: assistantId,
} as ChatDetail;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reload with an active run: the first reconcile happens at 1 s, before any stream frame', async () => {
  const onTreeRefresh = vi.fn(async () => ({
    notModified: false as const,
    tree: active,
    etag: 'W/"v1.etag-1"',
  }));
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={active}
      onTreeRefresh={onTreeRefresh}
    >
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  await vi.advanceTimersByTimeAsync(1_000);
  expect(onTreeRefresh).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('a 304 stores the tag for the next poll and updates no state', async () => {
  const onTreeUpdate = vi.fn();
  const seen: Array<string | undefined> = [];
  const onTreeRefresh = vi.fn(
    (_signal: AbortSignal, ifNoneMatch: string | undefined) => {
      seen.push(ifNoneMatch);
      return Promise.resolve({
        notModified: true as const,
        etag: 'W/"v1.unmodified"',
      });
    },
  );
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={active}
      onTreeRefresh={onTreeRefresh}
      onTreeUpdate={onTreeUpdate}
    >
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  // First poll sends nothing, stores the tag; the second poll resends it.
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(seen).toEqual([undefined, 'W/"v1.unmodified"']);
  // A 304 keeps the canonical tree object: nothing was applied.
  expect(onTreeUpdate).not.toHaveBeenCalled();
  await view.unmount();
});

const idle = {
  ...active,
  messages: active.messages.map((message) =>
    message.role === 'assistant'
      ? { ...message, runId: undefined, status: 'completed' }
      : message,
  ),
} as ChatDetail;

it('keeps polling while a terminal answer has an unresolved delegate-subagent operation', async () => {
  // Parent cancellation can terminalize while a claimed child is still
  // cancelling. The canonical tree then attests no active parent run, but the
  // still-pending delegate operation is durable evidence that child terminal
  // reconciliation is incomplete; disarming the poll here strands the UI before
  // the canonical stopped row exists.
  const unresolved = {
    ...idle,
    messages: idle.messages.map((message) =>
      message.role === 'assistant'
        ? {
            ...message,
            status: 'cancelled',
            operations: [
              {
                operationId: '55555555-5555-4555-8555-555555555555',
                kind: 'approval',
                status: 'pending',
                approvalRequired: false,
                snapshotHash:
                  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                expiresAt: null,
                decidedAt: null,
                toolName: 'delegate_subagent',
              },
            ],
          }
        : message,
    ),
  } as ChatDetail;
  const onTreeRefresh = vi.fn(async () => ({
    notModified: true as const,
    etag: 'W/"v1.unresolved"',
  }));
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={unresolved}
      onTreeRefresh={onTreeRefresh}
    >
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  await vi.advanceTimersByTimeAsync(1_000);
  expect(onTreeRefresh).toHaveBeenCalledTimes(1);
  await view.unmount();
});

let sendNow: (() => void) | undefined;
function SendControl() {
  const aui = useAui();
  sendNow = () => {
    const composer = aui.thread.composer();
    composer.setText('In-flight prompt');
    void composer.send();
  };
  return null;
}

it('keeps polling while the SDK reports an active run before the wire has a run id', async () => {
  // The transport's terminal event clears serverActiveRunId while the SDK
  // status can still say submitted/streaming; if enablement keys only on the
  // wire id the loop dies mid-run and the terminal reconcile never runs
  // (run-46612319701: regenerate sibling landed with no branch navigator).
  const onTreeRefresh = vi.fn(async () => ({
    notModified: false as const,
    tree: idle,
    etag: 'W/"v1.idle"',
  }));
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={idle}
      onTreeRefresh={onTreeRefresh}
    >
      <SendControl />
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  await act(async () => sendNow?.());
  await vi.advanceTimersByTimeAsync(2_500);
  expect(onTreeRefresh).toHaveBeenCalled();
  await view.unmount();
});

it('does not abort an in-flight send while the wire has not acknowledged the run', async () => {
  // The converse: a submitted send whose run has not materialized on the wire
  // yet is not a stuck stream — the terminal branch must not call chat.stop()
  // on it.
  const requests: { url: unknown; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      requests.push({ url, init });
      return new Promise<Response>(() => undefined);
    }),
  );
  const onTreeRefresh = vi.fn(async () => ({
    notModified: false as const,
    tree: idle,
    etag: 'W/"v1.idle"',
  }));
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={idle}
      onTreeRefresh={onTreeRefresh}
    >
      <SendControl />
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  await act(async () => sendNow?.());
  await vi.advanceTimersByTimeAsync(5_000);
  const sends = requests.filter((request) =>
    String(request.url).endsWith('/messages'),
  );
  expect(sends).toHaveLength(1);
  expect(sends[0]!.init?.signal?.aborted).not.toBe(true);
  await view.unmount();
});

it('keeps the in-flight events stream alive through the settle grace so a late finish frame survives', async () => {
  // The terminal branch invalidated the transport's stream before the settle
  // grace ran — a finish frame still in flight was dropped no matter how
  // generous the grace was (chat-recovery.spec.ts:1051 on run 46619898337).
  // The invalidation belongs after the grace, on the stuck-stream path only.
  const requests: { url: unknown; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      requests.push({ url, init });
      if (String(url).endsWith(`/runs/${runId}/events`)) {
        // A live stream that delivered `start` (SDK reports streaming) and
        // then stalls: the finish frame never arrives inside the test.
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({
                  type: 'start',
                  runId,
                  messageId: assistantId,
                })}\n\n`,
              ),
            );
          },
        });
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: {
              'content-type': 'text/event-stream',
              'x-lexon-stream-recovery-result': 'snapshot',
            },
          }),
        );
      }
      return new Promise<Response>(() => undefined);
    }),
  );
  const onTreeRefresh = vi
    .fn()
    .mockResolvedValueOnce({
      notModified: false as const,
      tree: active,
      etag: 'W/"v1.active"',
    })
    .mockResolvedValue({
      notModified: false as const,
      tree: idle,
      etag: 'W/"v1.idle"',
    });
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={active}
      onTreeRefresh={onTreeRefresh}
    >
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  // Mounting with an active run opens the run-events stream; the first poll
  // acknowledges it on the wire.
  await vi.advanceTimersByTimeAsync(1_000);
  const events = requests.filter((request) =>
    String(request.url).endsWith(`/runs/${runId}/events`),
  );
  expect(events).toHaveLength(1);
  // The second poll observes the wire-terminal tree and enters the settle
  // grace while the SDK still streams — inside it the events stream must
  // stay open so a late finish can land.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(events[0]!.init?.signal?.aborted).not.toBe(true);
  await vi.advanceTimersByTimeAsync(800);
  expect(events[0]!.init?.signal?.aborted).not.toBe(true);
  // Once the grace expires the stream is wedged (finish never arrived): the
  // stuck-stream path invalidates and aborts it.
  await vi.advanceTimersByTimeAsync(5_000);
  expect(events[0]!.init?.signal?.aborted).toBe(true);
  await view.unmount();
});

it('unmounting during an in-flight poll aborts the tree fetch signal', async () => {
  const requests: { url: unknown; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: unknown, init?: RequestInit) => {
      requests.push({ url, init });
      return new Promise<Response>(() => undefined);
    }),
  );
  const client = createChatClient({ baseUrl: '/api' });
  const view = await render(
    <ChatRuntime
      actorScope="tenant-1:user-1"
      chatId={chatId}
      tree={active}
      onTreeRefresh={(signal, ifNoneMatch) =>
        client.get(chatId, { signal, ifNoneMatch })
      }
    >
      <ThreadPrimitive.Root />
    </ChatRuntime>,
  );
  await vi.advanceTimersByTimeAsync(1_000);
  const treeRequests = requests.filter(
    (request) => request.url === `/api/chats/${chatId}`,
  );
  expect(treeRequests).toHaveLength(1);
  await view.unmount();
  expect(treeRequests[0]!.init?.signal?.aborted).toBe(true);
});
