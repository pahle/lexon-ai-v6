/**
 * F19 task 9 fetch-based SSE reader (spec §4.4): browser `EventSource`
 * cannot send Authorization headers, so the add-in reads run-event streams
 * through fetch with the bearer credential. The reader:
 * - always omits cookies and carries the client version header;
 * - parses the wire format incrementally — frames may split across chunks
 *   and data may span multiple lines;
 * - resumes with Last-Event-ID after a dropped connection so no committed
 *   stream event is ever lost mid-run;
 * - stops cleanly on terminal frames, never reconnects after 4xx (the
 *   bearer/permission state is a caller concern), and honors aborts.
 */
import { ADDIN_BUILD_VERSION, ADDIN_VERSION_HEADER } from '../version.js';

export interface SseFrame {
  readonly id: string | null;
  readonly event: string;
  readonly data: string;
}

export interface SseReaderOptions {
  readonly url: string;
  readonly bearerToken: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly lastEventId?: string;
  readonly reconnectDelayMs?: number;
  readonly maxReconnects?: number;
  onFrame(frame: SseFrame): void;
  isTerminal?(frame: SseFrame): boolean;
}

export class SseHttpError extends Error {
  constructor(readonly status: number) {
    super(`SSE request failed with status ${status}`);
  }
}

const parseFrames = (buffer: string): { frames: SseFrame[]; rest: string } => {
  const frames: SseFrame[] = [];
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  for (const part of parts) {
    if (part.trim().length === 0) continue;
    let id: string | null = null;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of part.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('id:')) id = line.slice(3).trimStart();
      else if (line.startsWith('event:')) event = line.slice(6).trimStart();
      else if (line.startsWith('data:'))
        dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) continue;
    frames.push({ id, event, data: dataLines.join('\n') });
  }
  return { frames, rest };
};

export async function readEventStream(
  options: SseReaderOptions,
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const delay = options.reconnectDelayMs ?? 1_000;
  const maxReconnects = options.maxReconnects ?? 20;
  let lastEventId = options.lastEventId ?? null;
  let reconnects = 0;

  for (;;) {
    if (options.signal?.aborted) return;
    const headers: Record<string, string> = {
      accept: 'text/event-stream',
      authorization: `Bearer ${options.bearerToken}`,
      [ADDIN_VERSION_HEADER]: ADDIN_BUILD_VERSION,
    };
    if (lastEventId) headers['last-event-id'] = lastEventId;
    const response = await fetchImpl(options.url, {
      method: 'GET',
      credentials: 'omit',
      headers,
      signal: options.signal ?? null,
    });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500)
        throw new SseHttpError(response.status);
      // 5xx is recoverable — fall through to reconnect.
    } else {
      let sawTerminal = false;
      try {
        const reader = response.body?.getReader();
        if (!reader) throw new Error('SSE response has no body');
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { frames, rest } = parseFrames(buffer);
          buffer = rest;
          for (const frame of frames) {
            if (frame.id) lastEventId = frame.id;
            options.onFrame(frame);
            if (options.isTerminal?.(frame)) sawTerminal = true;
          }
          if (sawTerminal) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      } catch (error) {
        if (options.signal?.aborted) return;
        if (sawTerminal) return;
        void error;
      }
      if (sawTerminal) return;
      // Stream ended without a terminal frame — reconnectable per the
      // adjudicated resume semantics; Last-Event-ID carries the position.
    }
    reconnects += 1;
    if (reconnects > maxReconnects)
      throw new Error('SSE reconnect budget exhausted');
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
