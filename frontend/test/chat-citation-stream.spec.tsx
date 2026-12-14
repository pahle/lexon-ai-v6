import { expect, it } from 'vitest';
import type {
  ChatStreamHandlers,
  UIMessageChunk,
} from '../src/lib/chat-stream.js';

const runId = '33333333-3333-4333-8333-333333333333';
const assistantId = '44444444-4444-4444-8444-444444444444';
const operationId = '55555555-5555-4555-8555-555555555555';
const versionId = '123e4567-e89b-42d3-a456-426614174000';

const citation = {
  citationId: `${assistantId}:1`,
  chunkRef: { documentVersionId: versionId, chunkIndex: 2 },
  quote: 'Supplier shall indemnify Customer',
  status: 'verified' as const,
  tier: 1 as const,
  ocrLowConfidence: false,
  anchor: { pageStart: 3, pageEnd: 3 },
  position: 42,
};

const activity = {
  operationId,
  scopeLabel: 'matter' as const,
  matchCount: 2,
  coverage: { total: 3, indexed: 2, pending: 1, failed: 0 },
  armStats: { fullText: 2, trigram: 1 },
  errorCategory: null,
  queryText: 'pasal 12',
  interpretation: {
    keywordCount: 0,
    articleReferenceCount: 1,
    expansions: [],
    truncatedExpansions: 0,
  },
};

function streamChunks(
  frames: readonly unknown[],
  handlers: ChatStreamHandlers = {},
): Promise<UIMessageChunk[]> {
  return import('../src/lib/chat-stream.js').then(
    async ({ createChatUIMessageStream }) => {
      const response = new Response(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      );
      const reader = createChatUIMessageStream(response, handlers).getReader();
      const chunks: UIMessageChunk[] = [];
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        chunks.push(result.value);
      }
      return chunks;
    },
  );
}

it('passes typed citation and search-activity data events through as AI SDK data chunks', async () => {
  const chunks = await streamChunks([
    { version: 1, type: 'start', runId, messageId: assistantId },
    {
      version: 1,
      type: 'data-citation',
      runId,
      id: citation.citationId,
      data: citation,
    },
    {
      version: 1,
      type: 'data-search-activity',
      runId,
      id: operationId,
      data: activity,
    },
  ]);

  expect(chunks).toContainEqual({
    type: 'data-citation',
    id: citation.citationId,
    data: citation,
  });
  expect(chunks).toContainEqual({
    type: 'data-search-activity',
    id: operationId,
    data: activity,
  });
});

it('passes a live workflow-applied data event through as an AI SDK data chunk', async () => {
  const applied = {
    workflowId: '77777777-7777-4777-8777-777777777777',
    title: 'Contract review',
    scope: 'personal' as const,
    source: 'tool' as const,
    operationId,
  };
  const chunks = await streamChunks([
    { version: 1, type: 'start', runId, messageId: assistantId },
    {
      version: 1,
      type: 'data-workflow-applied',
      runId,
      id: operationId,
      data: applied,
    },
  ]);

  expect(chunks).toContainEqual({
    type: 'data-workflow-applied',
    id: operationId,
    data: applied,
  });
});

it('replays typed data parts from a recovery snapshot exactly once', async () => {
  const chunks = await streamChunks([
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
      partCount: 2,
      operationCount: 0,
    },
    {
      version: 1,
      type: 'snapshot-part',
      partIndex: 0,
      chunkIndex: 0,
      partType: 'data-citation',
      id: citation.citationId,
      data: citation,
      final: true,
    },
    {
      version: 1,
      type: 'snapshot-part',
      partIndex: 1,
      chunkIndex: 0,
      partType: 'data-search-activity',
      id: operationId,
      data: activity,
      final: true,
    },
    {
      version: 1,
      type: 'snapshot-end',
      partCount: 2,
      operationCount: 0,
    },
  ]);

  expect(chunks.filter((chunk) => chunk.type === 'data-citation')).toHaveLength(
    1,
  );
  expect(chunks).toContainEqual({
    type: 'data-citation',
    id: citation.citationId,
    data: citation,
  });
  expect(chunks).toContainEqual({
    type: 'data-search-activity',
    id: operationId,
    data: activity,
  });
});
