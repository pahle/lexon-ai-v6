import type {
  TabularCellStatus,
  TabularOutputType,
  TabularRunEstimate,
} from '@lexon/contracts';

/** Conservative extraction planning constants. The model context budget is
 * derived from the approved chat run envelope, then discounted so prompt
 * scaffolding, output schema, citations, and provider tokenizer drift never
 * consume the whole theoretical window. */
export const TABULAR_MODEL_CONTEXT_TOKENS = 360_448;
export const TABULAR_CONTEXT_SAFETY_NUMERATOR = 3;
export const TABULAR_CONTEXT_SAFETY_DENOMINATOR = 5;
export const TABULAR_FULL_DOCUMENT_TOKEN_LIMIT = Math.floor(
  (TABULAR_MODEL_CONTEXT_TOKENS * TABULAR_CONTEXT_SAFETY_NUMERATOR) /
    TABULAR_CONTEXT_SAFETY_DENOMINATOR,
);
export const TABULAR_RETRIEVAL_CONTEXT_TOKENS = 65_536;
export const TABULAR_MAX_COLUMNS_PER_SCHEMA = 20;
export const TABULAR_MAX_SCHEMA_COMPLEXITY = 24;
export const TABULAR_OUTPUT_TOKENS_PER_CELL = 160;
export const TABULAR_OUTPUT_TOKENS_PER_CALL = 256;
/** STOP (c) first-pass recalibration, replacing the flat 2048-token overhead:
 * measured fixed prompt anatomy (instructions, boundary scaffolding, message
 * framing) plus the serialized output-schema cost per extracted column
 * (citations are inlined per cell, so schema size grows linearly with column
 * count). Both remain deliberate reservation margins above the measured
 * point values; the per-attempt reservation lane in token-estimator.ts is
 * untouched and stays conservative by design. */
export const TABULAR_PROMPT_BASE_TOKENS = 400;
export const TABULAR_SCHEMA_TOKENS_PER_COLUMN = 115;
// OpenRouter max-price ceiling used by the existing gateway, USD per million
// prompt/completion tokens. This is the conservative reservation card, not a
// claim of exact provider pricing; STOP (c) calibrates settled use.
export const TABULAR_PROMPT_PRICE_USD_PER_MILLION = 0.25;
export const TABULAR_COMPLETION_PRICE_USD_PER_MILLION = 1.0;

export interface TabularEstimatorRow {
  readonly id: string;
  readonly documentVersionId: string;
  readonly documentSizeBytes: number;
}
export interface TabularEstimatorColumn {
  readonly id: string;
  readonly outputType: TabularOutputType;
  readonly question: string;
  readonly modelOverride?: string | undefined;
}
export interface TabularEstimatorCell {
  readonly rowId: string;
  readonly columnId: string;
  readonly status: TabularCellStatus;
  readonly manuallyEdited: boolean;
}
export interface TabularExtractionGroup {
  readonly rowId: string;
  readonly columnIds: readonly string[];
  readonly model: string;
  readonly contextMode: 'full_document' | 'retrieval';
}
export interface TabularRunEstimateWithGroups extends TabularRunEstimate {
  readonly groups: readonly TabularExtractionGroup[];
}

const DEFAULT_MODEL = 'openai/gpt-6-luna';
const TARGET_STATUSES = new Set<TabularCellStatus>([
  'pending',
  'error',
  'stale',
  'cancelled',
]);

function estimateDocumentTokens(sizeBytes: number): number {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0)
    throw new Error('Invalid document size');
  return Math.max(1, Math.ceil(sizeBytes / 4));
}

function estimateVersion(
  groups: readonly TabularExtractionGroup[],
  input: {
    rows: readonly TabularEstimatorRow[];
    columns: readonly TabularEstimatorColumn[];
    overwriteManualEdits: boolean;
  },
): number {
  const serialized = JSON.stringify({
    rows: input.rows.map((row) => [
      row.id,
      row.documentVersionId,
      row.documentSizeBytes,
    ]),
    columns: input.columns.map((column) => [
      column.id,
      column.outputType,
      column.question,
      column.modelOverride ?? null,
    ]),
    overwriteManualEdits: input.overwriteManualEdits,
    groups: groups.map((group) => [group.rowId, group.columnIds, group.model]),
  });
  let hash = 2_166_136_261;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619) >>> 0;
  }
  return (hash % 2_147_483_647) + 1;
}

function roundedCost(tokens: number, pricePerMillion: number): number {
  return Number(((tokens * pricePerMillion) / 1_000_000).toFixed(6));
}

function schemaComplexity(column: TabularEstimatorColumn): number {
  const questionBytes = Buffer.byteLength(column.question, 'utf8');
  return Math.max(1, 1 + Math.floor(questionBytes / 500));
}

function splitBySchemaComplexity(
  columns: readonly TabularEstimatorColumn[],
): readonly (readonly TabularEstimatorColumn[])[] {
  const groups: TabularEstimatorColumn[][] = [];
  let current: TabularEstimatorColumn[] = [];
  let complexity = 0;
  for (const column of columns) {
    const cost = schemaComplexity(column);
    if (
      current.length > 0 &&
      (current.length >= TABULAR_MAX_COLUMNS_PER_SCHEMA ||
        complexity + cost > TABULAR_MAX_SCHEMA_COMPLEXITY)
    ) {
      groups.push(current);
      current = [];
      complexity = 0;
    }
    current.push(column);
    complexity += cost;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

export function estimateTabularRun(input: {
  rows: readonly TabularEstimatorRow[];
  columns: readonly TabularEstimatorColumn[];
  cells: readonly TabularEstimatorCell[];
  overwriteManualEdits: boolean;
  rowIds?: readonly string[];
  columnIds?: readonly string[];
}): TabularRunEstimateWithGroups {
  const rowById = new Map(input.rows.map((row) => [row.id, row]));
  const columnById = new Map(
    input.columns.map((column) => [column.id, column]),
  );
  const scopeRows = input.rowIds ? new Set(input.rowIds) : null;
  const scopeColumns = input.columnIds ? new Set(input.columnIds) : null;
  const targetKeys = new Set<string>();
  for (const cell of input.cells) {
    if (scopeRows && !scopeRows.has(cell.rowId)) continue;
    if (scopeColumns && !scopeColumns.has(cell.columnId)) continue;
    // Manual cells are preserved unless overwrite is confirmed; with
    // confirmation every non-running manual cell is a target, including done
    // ones. Non-manual done cells are never re-extracted.
    const eligible = cell.manuallyEdited
      ? input.overwriteManualEdits && cell.status !== 'running'
      : TARGET_STATUSES.has(cell.status);
    if (!eligible) continue;
    if (!rowById.has(cell.rowId) || !columnById.has(cell.columnId)) continue;
    targetKeys.add(`${cell.rowId}\0${cell.columnId}`);
  }

  const groups: TabularExtractionGroup[] = [];
  for (const row of input.rows) {
    const targetColumns = input.columns.filter((column) =>
      targetKeys.has(`${row.id}\0${column.id}`),
    );
    if (targetColumns.length === 0) continue;
    const byModel = new Map<string, typeof targetColumns>();
    for (const column of targetColumns) {
      const model = column.modelOverride ?? DEFAULT_MODEL;
      const existing = byModel.get(model) ?? [];
      existing.push(column);
      byModel.set(model, existing);
    }
    const documentTokens = estimateDocumentTokens(row.documentSizeBytes);
    const contextMode =
      documentTokens <= TABULAR_FULL_DOCUMENT_TOKEN_LIMIT
        ? 'full_document'
        : 'retrieval';
    for (const [model, columns] of byModel) {
      for (const slice of splitBySchemaComplexity(columns))
        groups.push({
          rowId: row.id,
          columnIds: slice.map((column) => column.id),
          model,
          contextMode,
        });
    }
  }

  let inputMin = 0;
  let inputMax = 0;
  let outputTokens = 0;
  for (const group of groups) {
    const row = rowById.get(group.rowId)!;
    const documentTokens = estimateDocumentTokens(row.documentSizeBytes);
    const contextTokens =
      group.contextMode === 'full_document'
        ? documentTokens
        : Math.min(documentTokens, TABULAR_RETRIEVAL_CONTEXT_TOKENS);
    const questionTokens = group.columnIds.reduce((total, columnId) => {
      const question = columnById.get(columnId)!.question;
      return total + Math.ceil(Buffer.byteLength(question, 'utf8') / 4) + 32;
    }, 0);
    const input =
      TABULAR_PROMPT_BASE_TOKENS +
      TABULAR_SCHEMA_TOKENS_PER_COLUMN * group.columnIds.length +
      contextTokens +
      questionTokens;
    inputMin += Math.max(1, Math.floor(input * 0.75));
    inputMax += Math.ceil(input * 1.25);
    outputTokens +=
      TABULAR_OUTPUT_TOKENS_PER_CALL +
      group.columnIds.length * TABULAR_OUTPUT_TOKENS_PER_CELL;
  }
  const inputCostMin = roundedCost(
    inputMin,
    TABULAR_PROMPT_PRICE_USD_PER_MILLION,
  );
  const inputCostMax = roundedCost(
    inputMax,
    TABULAR_PROMPT_PRICE_USD_PER_MILLION,
  );
  const outputCost = roundedCost(
    outputTokens,
    TABULAR_COMPLETION_PRICE_USD_PER_MILLION,
  );
  return {
    version: estimateVersion(groups, input),
    rowCount: input.rows.length,
    columnCount: input.columns.length,
    targetCellCount: targetKeys.size,
    estimatedModelCalls: groups.length,
    estimatedInputTokensMin: inputMin,
    estimatedInputTokensMax: inputMax,
    estimatedOutputTokens: outputTokens,
    estimatedCostUsdMin: Number((inputCostMin + outputCost * 0.75).toFixed(6)),
    estimatedCostUsdMax: Number((inputCostMax + outputCost).toFixed(6)),
    groups,
  };
}
