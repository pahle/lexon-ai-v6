import { expect, inject, it } from 'vitest';
import { loadEditDocumentDataset } from '../src/edit-document-suite.js';
import { runRealEvaluations } from '../src/real-evals.js';

function sseText(id: string, text: string): Response {
  const first = {
    id,
    model: 'openai/gpt-6-luna',
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
  const second = {
    id,
    model: 'openai/gpt-6-luna',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: 16,
      completion_tokens: 4,
      total_tokens: 20,
      cost: 0.00001,
    },
  };
  return new Response(
    `data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(second)}\n\ndata: [DONE]\n\n`,
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  );
}

function sseToolCall(id: string, argumentsText: string): Response {
  const first = {
    id,
    model: 'openai/gpt-6-luna',
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index: 0,
              id: `call-${id}`,
              type: 'function',
              function: { name: 'edit_document', arguments: argumentsText },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  };
  const second = {
    id,
    model: 'openai/gpt-6-luna',
    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
    usage: {
      prompt_tokens: 16,
      completion_tokens: 4,
      total_tokens: 20,
      cost: 0.00001,
    },
  };
  return new Response(
    `data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(second)}\n\ndata: [DONE]\n\n`,
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  );
}

function userPrompt(body: {
  messages?: readonly {
    role?: string;
    content?: string | readonly { text?: string }[];
  }[];
}): string {
  const message = [...(body.messages ?? [])]
    .reverse()
    .find((entry) => entry.role === 'user');
  if (!message) return '';
  return typeof message.content === 'string'
    ? message.content
    : (message.content ?? []).map((part) => part.text ?? '').join('\n');
}

it('runs the edit-document family inside the approved real-eval envelope using only the visible version id', async () => {
  const dataset = loadEditDocumentDataset();
  const observed: {
    prompt: string;
    body: { max_tokens?: number; tools?: unknown };
  }[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = await request.clone().text();
    const body = (await request.clone().json()) as {
      max_tokens?: number;
      tools?: unknown;
      messages?: readonly {
        role?: string;
        content?: string | readonly { text?: string }[];
      }[];
    };
    const prompt = userPrompt(body);
    observed.push({ prompt, body });
    const testCase = dataset.cases.find(
      (candidate) => candidate.prompt === prompt,
    );
    if (!testCase) return sseText('synthetic-generation', 'Synthetic answer.');
    const ordinal = observed.filter((entry) => entry.prompt === prompt).length;
    if (!testCase.proposal || ordinal % 2 === 0)
      return sseText(
        `${testCase.id}-answer`,
        testCase.expectedOutputMarkers[0] ?? 'READY',
      );
    const versionId = text.match(
      /selected document ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
    )?.[1];
    expect(versionId).toBeDefined();
    return sseToolCall(
      `${testCase.id}-edit`,
      JSON.stringify({ versionId, substitutions: [testCase.proposal] }),
    );
  };

  const report = await runRealEvaluations({
    budgetUsd: '0.10',
    maxRequests: 16,
    maxOutputTokens: 512,
    maxEstimatedInputTokens: 16384,
    editDocumentMaxEstimatedInputTokens: 18650,
    priceCeiling: { inputPerMillion: '0.25', outputPerMillion: '1.00' },
    timeoutMs: 300000,
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: true,
    fetch: fakeFetch,
    services: inject('evaluationServices'),
    env: {
      OPENROUTER_API_KEY: 'test-only-key',
      LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: new Date().toISOString().slice(0, 10),
      LEXON_REAL_EVAL_ALLOCATION_ATTESTED:
        '0.10-usd-dedicated-no-other-consumers',
    },
  });

  expect(report.cases).toEqual(
    dataset.cases.map((testCase) => ({
      caseId: testCase.id,
      score: 1,
      outcome: { transport: 'passed', assertion: 'passed' },
    })),
  );
  expect(observed.length).toBeLessThanOrEqual(16);
  expect(observed.length).toBe(13);
  expect(report.unknownAttemptCount).toBe(0);
  expect(JSON.stringify(observed[0]?.body.tools)).toContain('edit_document');
  for (const entry of observed)
    expect(entry.body.max_tokens).toBeLessThanOrEqual(512);
}, 180_000);

it('reports every edit-document case as not reached when the invocation budget stops before provider transport', async () => {
  const dataset = loadEditDocumentDataset();
  let providerRequests = 0;
  const fakeFetch: typeof fetch = async () => {
    providerRequests += 1;
    throw new Error('provider must not be invoked');
  };
  const report = await runRealEvaluations({
    budgetUsd: '0.000000000001',
    maxRequests: 16,
    maxOutputTokens: 512,
    maxEstimatedInputTokens: 16384,
    editDocumentMaxEstimatedInputTokens: 18650,
    priceCeiling: { inputPerMillion: '0.25', outputPerMillion: '1.00' },
    timeoutMs: 300000,
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: true,
    fetch: fakeFetch,
    services: inject('evaluationServices'),
    env: {
      OPENROUTER_API_KEY: 'test-only-key',
      LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: new Date().toISOString().slice(0, 10),
      LEXON_REAL_EVAL_ALLOCATION_ATTESTED:
        '0.10-usd-dedicated-no-other-consumers',
    },
  });

  expect(providerRequests).toBe(0);
  expect(report.cases).toEqual(
    dataset.cases.map((testCase) => ({
      caseId: testCase.id,
      score: 0,
      outcome: { transport: 'not_reached', assertion: 'not_reached' },
    })),
  );
}, 180_000);
