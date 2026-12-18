import { describe, expect, it } from 'vitest';
import {
  TabularCellSchema,
  TabularColumnCreateInputSchema,
  TabularExportStatusSchema,
  TabularManualEditInputSchema,
  TabularOutputTypeSchema,
  TabularReviewCreateInputSchema,
  TabularReviewStreamEventSchema,
  TabularRowSchema,
  TabularRunStartInputSchema,
  TabularShareInputSchema,
  TabularTypedValueSchema,
} from '../src/tabular-review.js';

const id = 'a1b2c3d4-1000-4000-8000-000000000001';
const otherId = 'a1b2c3d4-1000-4000-8000-000000000002';
const now = '2026-12-16T12:00:00.000Z';

describe('tabular review typed output contracts', () => {
  it('accepts every approved output type', () => {
    expect(TabularOutputTypeSchema.options).toEqual([
      'text',
      'number',
      'currency',
      'yes_no',
      'single_select',
      'multi_select',
      'date',
    ]);
  });

  it('validates typed values by output type and rejects malformed metadata', () => {
    for (const value of [
      { type: 'text', text: 'synthetic' },
      { type: 'number', value: 30, unit: 'days' },
      { type: 'currency', amount: 2500000000, currency: 'IDR' },
      { type: 'yes_no', value: true },
      { type: 'single_select', option: 'Indonesia' },
      { type: 'multi_select', options: ['PDP', 'security'] },
      { type: 'date', date: '2026-12-16' },
    ]) {
      const parsed = TabularTypedValueSchema.safeParse(value);
      expect(parsed.success, JSON.stringify(value)).toBe(true);
    }
    for (const malformed of [
      { type: 'currency', amount: '2500000000', currency: 'IDR' },
      { type: 'currency', amount: 1, currency: 'idr' },
      { type: 'yes_no', value: 'yes' },
      { type: 'single_select', option: '' },
      { type: 'multi_select', options: [] },
      { type: 'date', date: '16/12/2026' },
      { type: 'number', value: 30, unit: 'days', unexpected: true },
    ]) {
      expect(
        TabularTypedValueSchema.safeParse(malformed).success,
        JSON.stringify(malformed),
      ).toBe(false);
    }
  });
});

describe('tabular review input contracts', () => {
  it('validates bounded review, column, share, run, export, and manual-edit inputs', () => {
    expect(
      TabularReviewCreateInputSchema.safeParse({
        name: 'Synthetic review',
        matterId: id,
      }).success,
    ).toBe(true);
    expect(
      TabularReviewCreateInputSchema.safeParse({ name: '', matterId: id })
        .success,
    ).toBe(false);
    expect(
      TabularColumnCreateInputSchema.safeParse({
        label: 'Notice period',
        question: 'What notice period applies?',
        outputType: 'number',
        position: 0,
      }).success,
    ).toBe(true);
    expect(
      TabularColumnCreateInputSchema.safeParse({
        label: 'Notice period',
        question: 'What notice period applies?',
        outputType: 'multi_select',
        options: [],
        position: 0,
      }).success,
    ).toBe(false);
    expect(
      TabularShareInputSchema.safeParse({ userId: otherId, role: 'viewer' })
        .success,
    ).toBe(true);
    expect(
      TabularShareInputSchema.safeParse({ userId: otherId, role: 'owner' })
        .success,
    ).toBe(false);
    expect(
      TabularRunStartInputSchema.safeParse({
        estimateVersion: 1,
        overwriteManualEdits: false,
      }).success,
    ).toBe(true);
    expect(TabularExportStatusSchema.safeParse('ready').success).toBe(true);
    expect(
      TabularManualEditInputSchema.safeParse({
        value: { type: 'text', text: 'synthetic' },
        expectedVersion: 3,
        note: 'synthetic reviewer note',
      }).success,
    ).toBe(true);
  });
});

describe('tabular review DTO and stream contracts', () => {
  it('accepts an authorized cell DTO with citations and verification state', () => {
    expect(
      TabularCellSchema.safeParse({
        rowId: id,
        columnId: otherId,
        status: 'done',
        value: { type: 'text', text: 'synthetic' },
        citations: [
          {
            id: otherId,
            documentVersionId: id,
            page: 12,
            paragraph: 3,
            excerpt: 'synthetic citation excerpt',
            verificationState: 'verified',
          },
        ],
        verificationState: 'verified',
        manuallyEdited: false,
        manualNote: null,
        version: 2,
        updatedAt: now,
      }).success,
    ).toBe(true);
  });

  it('keeps stream events ID/count/status-only and rejects K1-bearing fields', () => {
    const valid = {
      type: 'cell_status',
      reviewId: id,
      rowId: id,
      columnId: otherId,
      status: 'done',
      version: 2,
      occurredAt: now,
    };
    expect(TabularReviewStreamEventSchema.safeParse(valid).success).toBe(true);
    const forbiddenEntries: Array<[string, unknown]> = [
      ['value', { type: 'text', text: 'k1' }],
      ['question', 'k1'],
      ['reasoning', 'k1'],
      ['excerpt', 'k1'],
      ['documentText', 'k1'],
    ];
    for (const [key, value] of forbiddenEntries) {
      expect(
        TabularReviewStreamEventSchema.safeParse({
          ...valid,
          [key]: value,
        }).success,
        key,
      ).toBe(false);
    }
  });
});

it('carries citation-jump container metadata on review rows', () => {
  expect(
    TabularRowSchema.safeParse({
      id,
      reviewId: otherId,
      position: 0,
      documentId: otherId,
      documentVersionId: id,
      documentLabel: 'synthetic.pdf',
      documentProjectId: otherId,
      libraryScope: null,
      libraryKind: null,
      version: 1,
    }).success,
  ).toBe(true);
  expect(
    TabularRowSchema.safeParse({
      id,
      reviewId: otherId,
      position: 0,
      documentVersionId: id,
      documentLabel: 'synthetic.pdf',
      version: 1,
    }).success,
  ).toBe(false);
});

describe('tabular review chat discovery contract', () => {
  it('defines a strict nullable review-chat binding response', async () => {
    const { TabularReviewChatSchema } =
      await import('../src/tabular-review.js');
    const chatId = '11111111-1111-4111-8111-111111111111';
    expect(
      TabularReviewChatSchema.safeParse({ chatId, access: 'owner' }).success,
    ).toBe(true);
    expect(TabularReviewChatSchema.safeParse({ chatId: null }).success).toBe(
      true,
    );
    expect(
      TabularReviewChatSchema.safeParse({ chatId, access: 'reader' }).success,
    ).toBe(true);
    expect(
      TabularReviewChatSchema.safeParse({ chatId, access: 'editor' }).success,
    ).toBe(false);
    expect(
      TabularReviewChatSchema.safeParse({ chatId, extra: true }).success,
    ).toBe(false);
  });
});
