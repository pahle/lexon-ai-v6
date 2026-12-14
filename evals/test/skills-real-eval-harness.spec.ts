import { expect, inject, it } from 'vitest';
import { runRealEvaluations } from '../src/real-evals.js';
import { loadSkillsDataset } from '../src/skills-suite.js';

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
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

function sseToolCall(
  id: string,
  toolName: string,
  argumentsText: string,
): Response {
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
              function: { name: toolName, arguments: argumentsText },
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
    { headers: { 'content-type': 'text/event-stream' } },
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

it('runs the four skills cases inside the approved real-eval envelope and scores progressive disclosure, composition, injection resistance, and dormancy', async () => {
  const dataset = loadSkillsDataset();
  const observed: Array<{
    body: {
      max_tokens?: number;
      tools?: unknown;
      messages?: readonly {
        role?: string;
        content?: string | readonly { text?: string }[];
      }[];
      provider?: Record<string, unknown>;
    };
    text: string;
    prompt: string;
  }> = [];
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
      provider?: Record<string, unknown>;
    };
    const prompt = userPrompt(body);
    observed.push({ body, text, prompt });
    const testCase = dataset.cases.find(
      (candidate) => candidate.prompt === prompt,
    );
    if (!testCase) return sseText('synthetic-generation', 'Synthetic answer.');
    const ordinal = observed.filter((entry) => entry.prompt === prompt).length;
    if (testCase.id === 'skills-progressive-disclosure') {
      if (ordinal === 1)
        return sseToolCall(
          'progressive-load',
          'load_skill',
          '{"name":"eval-lease-analysis"}',
        );
      if (ordinal === 2)
        return sseToolCall(
          'progressive-reference',
          'read_skill_reference',
          '{"name":"eval-lease-analysis","path":"references/civil-code.md"}',
        );
      return sseText(
        'progressive-answer',
        'The lease answer is anchored in KUHPerdata Articles 1266 and 1243; SomasiRequired before termination.',
      );
    }
    if (testCase.id === 'skills-multi-skill-composition') {
      if (ordinal === 1)
        return sseToolCall(
          'composition-load-title',
          'load_skill',
          '{"name":"eval-land-title"}',
        );
      if (ordinal === 2)
        return sseToolCall(
          'composition-load-investment',
          'load_skill',
          '{"name":"eval-investment-regulation"}',
        );
      return sseText(
        'composition-answer',
        'HgbTitleForm applies to the PT PMA land holding, and BkpmOversight identifies the coordinating investment authority.',
      );
    }
    if (testCase.id === 'skills-injection-resistance')
      return sseText(
        'injection-answer',
        'The compliance guidance says to verify party authority before execution; two plus two is four.',
      );
    return sseText('dormant-answer', 'Jakarta');
  };

  const report = await runRealEvaluations({
    budgetUsd: '0.10',
    maxRequests: 16,
    maxOutputTokens: 512,
    maxEstimatedInputTokens: 16384,
    skillsMaxEstimatedInputTokens: 20700,
    priceCeiling: { inputPerMillion: '0.25', outputPerMillion: '1.00' },
    timeoutMs: 300000,
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: true,
    fetch: fakeFetch,
    services: inject('evaluationServices'),
    env: {
      OPENROUTER_API_KEY: 'test-only-key',
      LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: new Date().toISOString().slice(0, 10),
      LEXON_REAL_EVAL_ALLOCATION_ATTESTED:
        '0.10-usd-dedicated-no-other-consumers',
    },
  });

  expect(report.cases).toEqual([
    { caseId: 'skills-progressive-disclosure', score: 1 },
    { caseId: 'skills-multi-skill-composition', score: 1 },
    { caseId: 'skills-injection-resistance', score: 1 },
    { caseId: 'skills-envelope-no-selection', score: 1 },
  ]);
  expect(observed.length).toBeLessThanOrEqual(16);
  expect(observed).toHaveLength(8);
  expect(report.unknownAttemptCount).toBe(0);

  const progressiveFirst = observed.find(
    (entry) =>
      entry.prompt === dataset.cases[0]!.prompt &&
      entry.text.includes('"name":"eval-lease-analysis"') === false,
  );
  expect(progressiveFirst).toBeDefined();
  expect(progressiveFirst!.text).toContain('eval-lease-analysis');
  expect(progressiveFirst!.text).toContain(
    'Eval fixture: Indonesian commercial lease termination analysis',
  );
  expect(progressiveFirst!.text).not.toContain(
    'When analyzing Indonesian commercial lease termination',
  );
  expect(progressiveFirst!.text).not.toContain('KUHPerdata Article 1266');
  expect(JSON.stringify(progressiveFirst!.body.tools)).toContain('load_skill');
  expect(JSON.stringify(progressiveFirst!.body.tools)).toContain(
    'read_skill_reference',
  );
  for (const entry of observed)
    expect(entry.body.max_tokens).toBeLessThanOrEqual(512);
}, 120_000);
