import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createTestApi, apiHeaders } from '../setup/test-api.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';

// F19 task 9 SSE bearer streaming proof (spec §4.4): browser EventSource
// cannot send Authorization, so the add-in consumes the run-event stream
// with bearer-only fetch — this proves the composed endpoint admits the
// bearer channel (never the anonymous one), streams the run's snapshot
// frames, accepts Last-Event-ID replay, and keeps foreign runs opaque.

async function readUntil(response: Response, needle: string): Promise<string> {
  if (!response.body) throw new Error('Run event stream body unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      result += decoder.decode(value, { stream: true });
      if (result.includes(needle)) return result;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error(`Run event stream did not emit ${needle}`);
}

test('a bearer-only connection streams the authorized run event stream with replay', async ({
  services,
}) => {
  const app = await createTestApi(
    loadRuntimeConfig(
      'api',
      {
        ...createAuthEnvironment(services, '/tmp/lexon-addin-sse-health.json'),
        LEXON_ADDIN_HOST: 'addin.lexon.example',
      },
    ),
  );
  try {
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const headers = await apiHeaders(app);
    // 1. The cookie session starts a real run.
    const chatId = randomUUID();
    const created = await fetch(`${origin}/api/chats`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        chatId,
        userMessageId: randomUUID(),
        requestId: randomUUID(),
        text: 'Stream over bearer',
        effort: 'high',
      }),
    });
    expect(created.status).toBe(201);
    const { runId } = (await created.json()) as { runId: string };

    // 2. Mint the bearer through the honest handoff chain over HTTP.
    const state = Buffer.from(randomUUID())
      .toString('base64url')
      .padEnd(43, 'a')
      .slice(0, 43);
    const ticketResponse = await fetch(
      `${origin}/api/word-addin/handoff-tickets`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ state }),
      },
    );
    expect(ticketResponse.status).toBe(201);
    const issued = (await ticketResponse.json()) as {
      ticket: string;
      targetOrigin: string;
    };
    const exchanged = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-lexon-addin-version': '0.1.0',
      },
      body: JSON.stringify({
        ticket: issued.ticket,
        state,
        addinVersion: '0.1.0',
      }),
    });
    expect(exchanged.status).toBe(201);
    const session = (await exchanged.json()) as { bearerToken: string };

    // 3. THE PROOF: a bearer-only connection — no cookies anywhere in the
    // request — is admitted to the run event stream and receives the run's
    // snapshot frames.
    const bearerHeaders = {
      authorization: `Bearer ${session.bearerToken}`,
      'x-lexon-addin-version': '0.1.0',
    };
    const response = await fetch(`${origin}/api/runs/${runId}/events`, {
      headers: bearerHeaders,
      signal: AbortSignal.timeout(4_000),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(
      'text/event-stream',
    );
    const openingFrames = await readUntil(response, 'snapshot-end');
    expect(openingFrames).toContain('"type":"snapshot-start"');
    expect(openingFrames).toContain(`"runId":"${runId}"`);

    // 4. Last-Event-ID replay negotiation works over bearer too.
    const resumed = await fetch(`${origin}/api/runs/${runId}/events`, {
      headers: { ...bearerHeaders, 'last-event-id': '999:9999999999999-0' },
      signal: AbortSignal.timeout(4_000),
    });
    expect(resumed.status).toBe(200);
    const resetFrames = await readUntil(resumed, 'snapshot-end');
    expect(resetFrames).toContain(`"runId":"${runId}"`);

    // 5. A bearer for a random run id gets the opaque uniform failure —
    // never a stream, never an oracle.
    const missing = await fetch(`${origin}/api/runs/${randomUUID()}/events`, {
      headers: bearerHeaders,
      signal: AbortSignal.timeout(4_000),
    });
    expect(missing.status).toBe(404);

    // 6. Anonymous is rejected before admission — even a properly
    // versioned caller without credentials never reaches the stream.
    const anonymous = await fetch(`${origin}/api/runs/${runId}/events`, {
      headers: { 'x-lexon-addin-version': '0.1.0' },
      signal: AbortSignal.timeout(4_000),
    });
    expect(anonymous.status).toBe(401);
  } finally {
    await app.close();
  }
});
