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

  it('captures the generation id from the real provider response envelope', async () => {
    const completion = {
      id: 'gen-live-shape-proof',
      model: 'openai/gpt-6-luna',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({ value: 'captured' }),
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 101,
        completion_tokens: 23,
        total_tokens: 124,
        cost: 0.000123,
      },
    };
    const fetchImpl = async () =>
      new Response(JSON.stringify(completion), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const caller = createTabularStructuredModelCaller({
      allowlist,
      key: 'test-key',
      attestation: '2026-12-17',
      fetch: fetchImpl as typeof fetch,
    });
    const result = await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'Extract.',
      messages: [{ role: 'user' as const, content: 'cell' }],
      schema: z.strictObject({ value: z.string() }),
      maxOutputTokens: 64,
      signal: new AbortController().signal,
    });
    expect(result.generationId).toBe('gen-live-shape-proof');
    expect(result.costUsd).toBe('0.000123');
    expect(result.provider).toBeUndefined();
  });

  it('captures the observed provider when the response body carries it', async () => {
    const completion = {
      id: 'gen-with-provider',
      model: 'openai/gpt-6-luna',
      provider: 'azure',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({ value: 'captured' }),
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 101,
        completion_tokens: 23,
        total_tokens: 124,
        cost: 0.000123,
      },
    };
    const fetchImpl = async () =>
      new Response(JSON.stringify(completion), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const caller = createTabularStructuredModelCaller({
      allowlist,
      key: 'test-key',
      attestation: '2026-12-17',
      fetch: fetchImpl as typeof fetch,
    });
    const result = await caller.call({
      model: 'openai/gpt-6-luna',
      instructions: 'Extract.',
      messages: [{ role: 'user' as const, content: 'cell' }],
      schema: z.strictObject({ value: z.string() }),
      maxOutputTokens: 64,
      signal: new AbortController().signal,
    });
    expect(result.provider).toBe('azure');
    expect(result.generationId).toBe('gen-with-provider');
  });
});
