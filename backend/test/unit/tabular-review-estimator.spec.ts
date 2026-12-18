import { describe, expect, test } from 'vitest';
import {
  estimateTabularRun,
  TABULAR_FULL_DOCUMENT_TOKEN_LIMIT,
} from '../../src/modules/tabular-review/tabular-review-estimator.js';

function columns(count: number, overrides: Record<number, string> = {}) {
  return Array.from({ length: count }, (_, index) => ({
    id: `column-${index}`,
    outputType: 'text' as const,
    question: `Question ${index}?`,
    modelOverride: overrides[index],
  }));
}
function rows(
  count: number,
  sizeBytes = 40_000,
): { id: string; documentVersionId: string; documentSizeBytes: number }[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    documentVersionId: `version-${index}`,
    documentSizeBytes: sizeBytes,
  }));
}
function targets(inputRows: ReturnType<typeof rows>, columnCount: number) {
  return inputRows.flatMap((row) =>
    Array.from({ length: columnCount }, (_, index) => ({
      rowId: row.id,
      columnId: `column-${index}`,
      status: 'pending' as const,
      manuallyEdited: false,
    })),
  );
}

describe('tabular run estimator', () => {
  test('decomposes input estimates into measured base schema question and document components', () => {
    // STOP (c) first-pass recalibration: the flat 2048-token overhead is
    // replaced by the measured anatomy — ~400 base prompt tokens plus ~115
    // serialized-schema tokens per column — while context and question
    // accounting stay unchanged.
    const inputRows = rows(1, 40_000);
    const inputColumns = columns(3);
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 3),
      overwriteManualEdits: false,
    });
    expect(estimate.estimatedModelCalls).toBe(1);
    const documentTokens = Math.ceil(40_000 / 4);
    const questionTokens = inputColumns.reduce(
      (total, column) =>
        total + Math.ceil(Buffer.byteLength(column.question, 'utf8') / 4) + 32,
      0,
    );
    const input = 400 + 115 * 3 + documentTokens + questionTokens;
    expect(estimate.estimatedInputTokensMin).toBe(Math.floor(input * 0.75));
    expect(estimate.estimatedInputTokensMax).toBe(Math.ceil(input * 1.25));
  });


  test('groups the full 50 by 20 workload into one compatible call per document row', () => {
    const inputRows = rows(50);
    const inputColumns = columns(20);
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 20),
      overwriteManualEdits: false,
    });
    expect(estimate.targetCellCount).toBe(1000);
    expect(estimate.estimatedModelCalls).toBe(50);
    expect(estimate.groups).toHaveLength(50);
    expect(
      estimate.groups.every((group) => group.columnIds.length === 20),
    ).toBe(true);
    expect(estimate.estimatedInputTokensMin).toBeGreaterThan(0);
    expect(estimate.estimatedInputTokensMax).toBeGreaterThanOrEqual(
      estimate.estimatedInputTokensMin,
    );
    expect(estimate.estimatedCostUsdMax).toBeGreaterThanOrEqual(
      estimate.estimatedCostUsdMin,
    );
  });

  test('splits incompatible model overrides into separate calls for the same row', () => {
    const inputRows = rows(2);
    const inputColumns = columns(4, { 2: 'openai/other-reviewed-model' });
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 4),
      overwriteManualEdits: false,
    });
    expect(estimate.estimatedModelCalls).toBe(4);
    expect(estimate.groups[0]).toMatchObject({ rowId: 'row-0' });
    expect(
      estimate.groups
        .filter((group) => group.rowId === 'row-0')
        .map((group) => group.columnIds),
    ).toEqual([['column-0', 'column-1', 'column-3'], ['column-2']]);
  });

  test('splits over-complex combined schemas while preserving stable column order', () => {
    const inputRows = rows(1);
    const inputColumns = columns(13).map((column) => ({
      ...column,
      question: `Question ${column.id} ${'x'.repeat(1_200)}`,
    }));
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 13),
      overwriteManualEdits: false,
    });
    expect(estimate.estimatedModelCalls).toBe(2);
    expect(estimate.groups.map((group) => group.columnIds)).toEqual([
      columns(8).map((column) => column.id),
      columns(13)
        .slice(8)
        .map((column) => column.id),
    ]);
  });

  test('uses retrieval fallback above the conservative full-document threshold', () => {
    const inputRows = rows(1, (TABULAR_FULL_DOCUMENT_TOKEN_LIMIT + 10) * 4);
    const inputColumns = columns(3);
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 3),
      overwriteManualEdits: false,
    });
    expect(estimate.groups[0]).toMatchObject({
      contextMode: 'retrieval',
      rowId: 'row-0',
    });
    expect(estimate.estimatedInputTokensMax).toBeLessThan(
      TABULAR_FULL_DOCUMENT_TOKEN_LIMIT * 2,
    );
  });

  test('targets only pending error and stale cells and preserves manual or completed cells', () => {
    const inputRows = rows(1);
    const inputColumns = columns(5);
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: [
        {
          rowId: 'row-0',
          columnId: 'column-0',
          status: 'pending',
          manuallyEdited: false,
        },
        {
          rowId: 'row-0',
          columnId: 'column-1',
          status: 'done',
          manuallyEdited: false,
        },
        {
          rowId: 'row-0',
          columnId: 'column-2',
          status: 'error',
          manuallyEdited: false,
        },
        {
          rowId: 'row-0',
          columnId: 'column-3',
          status: 'stale',
          manuallyEdited: true,
        },
        {
          rowId: 'row-0',
          columnId: 'column-4',
          status: 'stale',
          manuallyEdited: false,
        },
      ],
      overwriteManualEdits: false,
    });
    expect(estimate.targetCellCount).toBe(3);
    expect(estimate.groups).toHaveLength(1);
    expect(estimate.groups[0]!.columnIds).toEqual([
      'column-0',
      'column-2',
      'column-4',
    ]);
  });

  test('includes a manually edited stale cell only after explicit overwrite confirmation', () => {
    const inputRows = rows(1);
    const inputColumns = columns(1);
    const cell = {
      rowId: 'row-0',
      columnId: 'column-0',
      status: 'stale' as const,
      manuallyEdited: true,
    };
    const skipped = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: [cell],
      overwriteManualEdits: false,
    });
    const overwritten = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: [cell],
      overwriteManualEdits: true,
    });
    expect(skipped.targetCellCount).toBe(0);
    expect(skipped.estimatedModelCalls).toBe(0);
    expect(overwritten.targetCellCount).toBe(1);
    expect(overwritten.estimatedModelCalls).toBe(1);
  });
  test('estimate version changes when extraction inputs or overwrite behavior change', () => {
    const inputRows = rows(1);
    const inputColumns = columns(1);
    const cells = targets(inputRows, 1);
    const base = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells,
      overwriteManualEdits: false,
    });
    const changedQuestion = estimateTabularRun({
      rows: inputRows,
      columns: [
        { ...inputColumns[0]!, question: 'A materially different question?' },
      ],
      cells,
      overwriteManualEdits: false,
    });
    const changedDocument = estimateTabularRun({
      rows: [{ ...inputRows[0]!, documentVersionId: 'replacement-version' }],
      columns: inputColumns,
      cells,
      overwriteManualEdits: false,
    });
    const changedOverwrite = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells,
      overwriteManualEdits: true,
    });
    expect(changedQuestion.version).not.toBe(base.version);
    expect(changedDocument.version).not.toBe(base.version);
    expect(changedOverwrite.version).not.toBe(base.version);
  });
  test('cancelled cells are retryable extraction targets', () => {
    const inputRows = rows(1);
    const inputColumns = columns(1);
    const estimate = estimateTabularRun({
      rows: inputRows,
      columns: inputColumns,
      cells: targets(inputRows, 1).map((cell) => ({
        ...cell,
        status: 'cancelled' as const,
      })),
      overwriteManualEdits: false,
    });
    expect(estimate.targetCellCount).toBe(1);
    expect(estimate.estimatedModelCalls).toBe(1);
  });
});
