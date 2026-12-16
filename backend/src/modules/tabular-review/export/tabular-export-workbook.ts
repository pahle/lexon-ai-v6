// F13 XLSX export builder — document-worker-owned. ExcelJS may only be
// imported inside this export module directory (boundary test enforced).
// Every string cell passes formula-injection neutralization: values starting
// with = + - @ are apostrophe-prefixed so they serialize as string cells
// with zero <f> elements (spike-verified). Row/cell/byte bounds are hard
// limits — exceeding them aborts the export with a safe error code rather
// than streaming unbounded K1 content.
import ExcelJS from 'exceljs';
import type { Writable } from 'node:stream';
import type {
  TabularCell,
  TabularColumn,
  TabularRow,
  TabularTypedValue,
} from '@lexon/contracts';

export const EXPORT_ROW_LIMIT = 500;
export const EXPORT_COLUMN_LIMIT = 100;
export const EXPORT_CELL_TEXT_LIMIT = 4096;
export const EXPORT_BYTE_LIMIT = 8 * 1024 * 1024;

export class TabularExportBoundsError extends Error {
  override readonly name = 'TabularExportBoundsError';
}

/** Spreadsheet formula-injection neutralization: the first character class
 * that spreadsheets interpret as formulas gets an apostrophe prefix so the
 * cell stays a literal string. Applied to every string written anywhere in
 * the workbook. */
export function neutralizeFormula(text: string): string {
  if (text.length === 0) return text;
  if (
    text.startsWith('=') ||
    text.startsWith('+') ||
    text.startsWith('-') ||
    text.startsWith('@')
  )
    return `'${text}`;
  return text;
}

function bounded(text: string, cap: number): string {
  const codePoints = [...text];
  return codePoints.length <= cap ? text : codePoints.slice(0, cap).join('');
}

function cellText(value: TabularTypedValue | null): string {
  if (value === null) return '';
  switch (value.type) {
    case 'text':
      return value.text;
    case 'number':
      return value.unit ? `${value.value} ${value.unit}` : `${value.value}`;
    case 'currency':
      return `${value.amount} ${value.currency}`;
    case 'yes_no':
      return value.value ? 'yes' : 'no';
    case 'single_select':
      return value.option;
    case 'multi_select':
      return value.options.join(', ');
    case 'date':
      return value.date;
  }
}

export interface ExportMatrixInput {
  readonly reviewName: string;
  readonly columns: readonly TabularColumn[];
  readonly rows: readonly TabularRow[];
  readonly cells: readonly TabularCell[];
}

/** Streams a two-sheet workbook: Matrix (rows × columns grid) and Overview
 * (review metadata + per-status counts). Uses the streaming writer with row
 * and worksheet commits so memory stays bounded regardless of grid size. */
export async function writeTabularExportWorkbook(
  input: ExportMatrixInput,
  stream: Writable,
): Promise<void> {
  if (input.rows.length > EXPORT_ROW_LIMIT)
    throw new TabularExportBoundsError('export row limit exceeded');
  if (input.columns.length > EXPORT_COLUMN_LIMIT)
    throw new TabularExportBoundsError('export column limit exceeded');
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useStyles: false,
    useSharedStrings: false,
  });
  try {
    let written = 0;
    const track = (text: string) => {
      written += Buffer.byteLength(text);
      if (written > EXPORT_BYTE_LIMIT)
        throw new TabularExportBoundsError('export byte limit exceeded');
      return text;
    };
    const matrix = workbook.addWorksheet('Matrix');
    const header = matrix
      .addRow([
        'Document',
        ...input.columns.map((column) =>
          neutralizeFormula(bounded(column.label, EXPORT_CELL_TEXT_LIMIT)),
        ),
      ])
      .commit();
    void header;
    const cellByKey = new Map<string, TabularCell>();
    for (const cell of input.cells)
      cellByKey.set(`${cell.rowId}::${cell.columnId}`, cell);
    for (const row of input.rows) {
      const values: string[] = [
        neutralizeFormula(bounded(row.documentLabel, EXPORT_CELL_TEXT_LIMIT)),
      ];
      for (const column of input.columns) {
        const cell = cellByKey.get(`${row.id}::${column.id}`);
        const text =
          cell === undefined || cell.value === null
            ? ''
            : neutralizeFormula(
                bounded(cellText(cell.value), EXPORT_CELL_TEXT_LIMIT),
              );
        values.push(track(text));
      }
      matrix.addRow(values).commit();
    }
    matrix.commit();

    const overview = workbook.addWorksheet('Overview');
    const counts = new Map<string, number>();
    for (const cell of input.cells)
      counts.set(cell.status, (counts.get(cell.status) ?? 0) + 1);
    overview
      .addRow(['Review', neutralizeFormula(bounded(input.reviewName, 240))])
      .commit();
    overview.addRow(['Rows', input.rows.length]).commit();
    overview.addRow(['Columns', input.columns.length]).commit();
    for (const [status, count] of [...counts.entries()].sort())
      overview.addRow([`Cells ${status}`, count]).commit();
    overview.commit();
    await workbook.commit();
  } catch (error) {
    stream.destroy();
    throw error;
  }
}
