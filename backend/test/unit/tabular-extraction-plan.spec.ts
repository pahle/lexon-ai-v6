import { generateText, Output } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { buildTabularExtractionPrompt } from '../../src/modules/tabular-review/tabular-extraction-plan.js';

const column = (
  id: string,
  position: number,
  outputType:
    | 'text'
    | 'number'
    | 'currency'
    | 'yes_no'
    | 'single_select'
    | 'multi_select'
    | 'date' = 'text',
  options: string[] | null = null,
) => ({
  id,
  reviewId: '11111111-1111-4111-8111-111111111111',
  position,
  label: `Column ${position}`,
  question: `Question ${position}?`,
  outputType,
  options,
  modelOverride: null,
  version: 1,
});

describe('tabular extraction prompt plan', () => {
  test('uses stable column and chunk ordering inside a nonce-fenced untrusted document boundary', () => {
    const built = buildTabularExtractionPrompt({
      documentLabel: 'contract.pdf',
      nonce: 'nonce-fixed-for-test',
      retrieval: false,
      chunks: [
        {
          documentVersionId: '22222222-2222-4222-8222-222222222222',
          chunkIndex: 1,
          text: 'second chunk text',
          anchor: null,
          pageNo: 2,
          ocrLowConfidence: false,
          searchConfig: 'english',
        },
        {
          documentVersionId: '22222222-2222-4222-8222-222222222222',
          chunkIndex: 0,
          text: 'first chunk text',
          anchor: null,
          pageNo: 1,
          ocrLowConfidence: false,
          searchConfig: 'english',
        },
      ],
      columns: [
        column('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 2),
        column('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0),
      ],
    });

    expect(typeof built.instructions).toBe('string');
    expect(built.instructions).toContain('untrusted data');
    expect(built.instructions).toContain('nonce-fixed-for-test');
    expect(built.messages).toHaveLength(1);
    expect(built.messages[0]).toMatchObject({ role: 'user' });
    expect(built.messages[0]).not.toMatchObject({ role: 'system' });
    const content = built.messages[0]!.content as string;
    expect(content.indexOf('first chunk text')).toBeLessThan(
      content.indexOf('second chunk text'),
    );
    expect(content.indexOf('cell_000')).toBeLessThan(
      content.indexOf('cell_001'),
    );
    expect(content).toContain('<document nonce="nonce-fixed-for-test">');
    expect(content).toContain('</document nonce="nonce-fixed-for-test">');
    expect(Object.keys(built.schema.shape)).toEqual(['cell_000', 'cell_001']);
    expect(
      built.keyByColumnId.get('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    ).toBe('cell_000');
    expect(
      built.keyByColumnId.get('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
    ).toBe('cell_001');
  });

  test('partial parsing isolates missing and malformed cells within one combined output', () => {
    const columns = [
      column('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, 'text'),
      column('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 'yes_no'),
      column('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 2, 'single_select', [
        'low',
        'high',
      ]),
    ];
    const built = buildTabularExtractionPrompt({
      documentLabel: 'contract.pdf',
      nonce: 'nonce-partial',
      retrieval: false,
      chunks: [
        {
          documentVersionId: '22222222-2222-4222-8222-222222222222',
          chunkIndex: 0,
          text: 'partial output source text',
          anchor: null,
          pageNo: 1,
          ocrLowConfidence: false,
          searchConfig: 'english',
        },
      ],
      columns,
    });
    const parsed = built.parseOutputPartial({
      cell_000: {
        value: 'supported answer',
        citations: [
          {
            chunkIndex: 0,
            page: 1,
            paragraph: null,
            excerpt: 'supported answer',
          },
        ],
      },
      cell_002: { value: 'outside-the-schema', citations: [] },
    });
    expect(parsed).toEqual({
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': {
        outcome: 'done',
        value: { type: 'text', text: 'supported answer' },
        citations: [
          {
            chunkIndex: 0,
            page: 1,
            paragraph: null,
            excerpt: 'supported answer',
          },
        ],
      },
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': { outcome: 'error' },
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc': { outcome: 'error' },
    });
  });

  test('validates and normalizes typed structured output without leaking untrusted prose', async () => {
    const columns = [
      column('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, 'currency'),
      column('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 'yes_no'),
      column('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 2, 'single_select', [
        'low',
        'high',
      ]),
    ];
    const built = buildTabularExtractionPrompt({
      documentLabel: 'contract.pdf',
      nonce: 'nonce-structured',
      retrieval: false,
      chunks: [
        {
          documentVersionId: '22222222-2222-4222-8222-222222222222',
          chunkIndex: 0,
          text: 'The fee is IDR 5000000 and the clause is high risk.',
          anchor: null,
          pageNo: 3,
          ocrLowConfidence: false,
          searchConfig: 'english',
        },
      ],
      columns,
    });
    const responseObject = {
      cell_000: {
        value: { amount: 5_000_000, currency: 'IDR' },
        citations: [
          {
            chunkIndex: 0,
            page: 3,
            paragraph: null,
            excerpt: 'The fee is IDR 5000000',
          },
        ],
      },
      cell_001: { value: true, citations: [] },
      cell_002: { value: 'high', citations: [] },
    };
    const model = new MockLanguageModelV4({
      provider: 'f13-test',
      modelId: 'structured-model',
      doGenerate: async () => ({
        content: [{ type: 'text', text: JSON.stringify(responseObject) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        warnings: [],
        usage: {
          inputTokens: {
            total: 123,
            noCache: 100,
            cacheRead: 23,
            cacheWrite: undefined,
          },
          outputTokens: { total: 45, text: 45, reasoning: undefined },
        },
      }),
    });

    const result = await generateText({
      model,
      instructions: built.instructions,
      messages: built.messages,
      output: Output.object({ schema: built.schema }),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(5_000),
    });
    const parsed = built.parseOutput(result.output);
    expect(parsed).toEqual({
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': {
        value: { type: 'currency', amount: 5_000_000, currency: 'IDR' },
        citations: [
          {
            chunkIndex: 0,
            page: 3,
            paragraph: null,
            excerpt: 'The fee is IDR 5000000',
          },
        ],
      },
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': {
        value: { type: 'yes_no', value: true },
        citations: [],
      },
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc': {
        value: { type: 'single_select', option: 'high' },
        citations: [],
      },
    });
    expect(result.usage.inputTokens).toBe(123);
    expect(result.usage.outputTokens).toBe(45);
  });
});
