import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTabularStructuredModelCaller } from '../../src/infrastructure/ai/index.js';

const allowlist = {
  version: 1,
  models: [
    {
      id: 'openai/gpt-6-luna',
      provider: 'azure',
      zeroDataRetention: true,
      reviewedAt: '2026-12-17T00:00:00.000Z',
    },
  ],
};

describe('createTabularStructuredModelCaller provider wiring', () => {
  it('reaches the real class-based provider with the pinned controls', async () => {
    const requests: { url: string; body: string }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return new Response('rejected after capture', { status: 500 });
    };
    const caller = createTabularStructuredModelCaller({
      allowlist,
      key: 'test-key',
      attestation: '2026-12-17',
      fetch: fetchImpl as typeof fetch,
    });
    await caller
      .call({
        model: 'openai/gpt-6-luna',
        instructions: 'Extract.',
        messages: [{ role: 'user' as const, content: 'cell' }],
        schema: z.strictObject({ value: z.string() }),
        maxOutputTokens: 16,
        signal: new AbortController().signal,
      })
      .catch(() => undefined);
    // The real provider model is class-based: an unbound doGenerate crashes
    // before any request is constructed, so a captured request proves the
    // receiver binding as well as the routing controls.
    expect(requests.length).toBeGreaterThan(0);
    const url = new URL(requests[0]!.url);
    expect(url.hostname).toBe('openrouter.ai');
    const body = JSON.parse(requests[0]!.body) as {
      provider?: { only?: string[]; zdr?: boolean; allow_fallbacks?: boolean };
    };
    expect(body.provider?.only).toEqual(['azure']);
    expect(body.provider?.zdr).toBe(true);
    expect(body.provider?.allow_fallbacks).toBe(false);
  });
});
