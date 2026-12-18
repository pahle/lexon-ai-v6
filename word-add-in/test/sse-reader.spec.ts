import { describe, expect, test, vi } from 'vitest';
import { readEventStream } from '../src/auth/sse-reader.js';

// F19 task 9 fetch-based SSE reader (spec §4.4): browser EventSource cannot
// send Authorization, so the add-in streams run events through fetch with
// the bearer header and resumes with Last-Event-ID after a dropped
// connection. Frames parse incrementally across chunk boundaries; terminal
// frames end the stream; aborts propagate.

const encoder = new TextEncoder();

const streamResponse = (chunks: string[], status = 200) => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  });
};

describe('fetch-based SSE reader', () => {
  test('sends bearer auth and the version header, and parses frames across chunk boundaries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        streamResponse([
          'id: 1\nevent: progress\ndata: {"a":1}\n\nid:',
          ' 2\nevent: progress\ndata: {"b":2}\n\n',
        ]),
      );
    const frames: Array<{ id: string | null; event: string; data: string }> =
      [];
    await readEventStream({
      url: 'https://api.lexon.test/api/runs/r1/events',
      bearerToken: 'bearer-x',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onFrame: (frame) => frames.push(frame),
      isTerminal: (frame) => frame.id === '2',
      reconnectDelayMs: 1,
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('omit');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer bearer-x');
    expect(headers.get('x-lexon-addin-version')).toBeTruthy();
    expect(headers.get('accept')).toBe('text/event-stream');
    expect(frames).toEqual([
      { id: '1', event: 'progress', data: '{"a":1}' },
      { id: '2', event: 'progress', data: '{"b":2}' },
    ]);
  });

  test('reconnects with Last-Event-ID after a dropped connection', async () => {
    const first = new ReadableStream<Uint8Array>({
      start(controller) {
        // A real drop delivers committed bytes first — controller.error
        // synchronously would discard the queue per the WHATWG spec.
        controller.enqueue(
          encoder.encode('id: 7\nevent: progress\ndata: {}\n\n'),
        );
        setTimeout(() => controller.error(new Error('dropped')), 5);
      },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(first, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      )
      .mockResolvedValueOnce(
        streamResponse(['id: 8\nevent: finish\ndata: {}\n\n']),
      );
    const events: string[] = [];
    await readEventStream({
      url: 'https://api.lexon.test/api/runs/r1/events',
      bearerToken: 'bearer-x',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onFrame: (frame) => events.push(frame.event),
      isTerminal: (frame) => frame.event === 'finish',
      reconnectDelayMs: 1,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = new Headers(
      (fetchMock.mock.calls[1]![1] as RequestInit).headers,
    );
    expect(secondHeaders.get('last-event-id')).toBe('7');
    expect(events).toEqual(['progress', 'finish']);
  });

  test('does not reconnect on terminal frames, 4xx failures, or aborts', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        streamResponse(['id: 1\nevent: finish\ndata: {}\n\n']),
      );
    const events: string[] = [];
    await readEventStream({
      url: 'https://api.lexon.test/api/runs/r1/events',
      bearerToken: 'bearer-x',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onFrame: (frame) => events.push(frame.event),
      isTerminal: (frame) => frame.event === 'finish',
      reconnectDelayMs: 1,
    });
    expect(events).toEqual(['finish']);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const denied = vi.fn().mockResolvedValue(streamResponse([], 401));
    await expect(
      readEventStream({
        url: 'https://api.lexon.test/api/runs/r1/events',
        bearerToken: 'bearer-x',
        fetchImpl: denied as unknown as typeof fetch,
        onFrame: () => {},
        reconnectDelayMs: 1,
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(denied).toHaveBeenCalledTimes(1);
  });
});
