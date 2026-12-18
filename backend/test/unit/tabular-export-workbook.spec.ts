import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import {
  EXPORT_ROW_LIMIT,
  TabularExportBoundsError,
  neutralizeFormula,
  writeTabularExportWorkbook,
} from '../../src/modules/tabular-review/export/tabular-export-workbook.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function col(id: string, label: string, position: number) {
  return {
    id,
    reviewId: 'r',
    position,
    label,
    outputType: 'text' as const,
    question: 'q',
    options: null,
    modelOverride: null,
    version: 1,
  };
}
function row(id: string, position: number, label: string) {
  return {
    id,
    reviewId: 'r',
    position,
    documentId: 'd',
    documentVersionId: 'v',
    documentLabel: label,
    documentProjectId: 'p',
    libraryScope: null,
    libraryKind: null,
    version: 1,
  };
}
function cell(rowId: string, columnId: string, text: string) {
  return {
    rowId,
    columnId,
    status: 'done' as const,
    value: { type: 'text' as const, text },
    citations: [],
    verificationState: 'verified' as const,
    manuallyEdited: false,
    manualNote: null,
    version: 1,
    updatedAt: '',
  };
}

async function build(input: Parameters<typeof writeTabularExportWorkbook>[0]) {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  await writeTabularExportWorkbook(input, stream);
  return Buffer.concat(chunks);
}

describe('tabular export workbook', () => {
  it('neutralizes spreadsheet formula sentinels everywhere strings appear', () => {
    for (const dangerous of ['=A1', '+SUM(1)', '-1+1', '@mention']) {
      expect(neutralizeFormula(dangerous).startsWith("'")).toBe(true);
    }
    expect(neutralizeFormula('safe text')).toBe('safe text');
    expect(neutralizeFormula('')).toBe('');
  });

  it('writes a Matrix sheet with document labels first and an Overview sheet', async () => {
    const xlsx = await build({
      reviewName: 'Q3 review',
      columns: [col('c1', 'Termination', 0), col('c2', 'Law', 1)],
      rows: [row('r1', 0, 'contract.pdf')],
      cells: [cell('r1', 'c1', 'ninety days'), cell('r1', 'c2', 'DKI')],
    });
    expect(xlsx.length).toBeGreaterThan(100);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx as never);
    const matrix = workbook.getWorksheet('Matrix');
    const overview = workbook.getWorksheet('Overview');
    expect(matrix).toBeDefined();
    expect(overview).toBeDefined();
    expect(matrix!.getRow(1).getCell(1).value).toBe('Document');
    expect(matrix!.getRow(1).getCell(2).value).toBe('Termination');
    expect(matrix!.getRow(2).getCell(1).value).toBe('contract.pdf');
    expect(matrix!.getRow(2).getCell(2).value).toBe('ninety days');
    expect(matrix!.getRow(2).getCell(3).value).toBe('DKI');
    expect(overview!.getRow(1).getCell(2).value).toBe('Q3 review');
  });

  it('serializes dangerous values as strings with zero formula elements', async () => {
    const xlsx = await build({
      reviewName: '=HYPERLINK("evil")',
      columns: [col('c1', '=cmd', 0)],
      rows: [row('r1', 0, '+1+2')],
      cells: [cell('r1', 'c1', '=2+5')],
    });
    // Formula elements appear as <f> tags inside worksheet XML parts; the
    // neutralized archive must contain none.
    const zip = xlsx.toString('binary');
    expect(zip).not.toContain('<f>');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx as never);
    const matrix = workbook.getWorksheet('Matrix');
    expect(matrix!.getRow(2).getCell(2).value).toBe("'=2+5");
    expect(matrix!.getRow(1).getCell(2).value).toBe("'=cmd");
  });

  it('refuses row counts beyond the hard bound', async () => {
    const rows = Array.from({ length: EXPORT_ROW_LIMIT + 1 }, (_, index) =>
      row(`r${index}`, index, 'doc'),
    );
    await expect(
      build({ reviewName: 'x', columns: [col('c1', 'c', 0)], rows, cells: [] }),
    ).rejects.toBeInstanceOf(TabularExportBoundsError);
  });
});

describe('ExcelJS module boundary', () => {
  it('keeps exceljs imports inside the document-worker export module only', () => {
    const root = join(__dirname, '../../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) {
          const text = readFileSync(full, 'utf8');
          if (
            /from 'exceljs'|require\('exceljs'\)/.test(text) &&
            !full.includes('modules/tabular-review/export/')
          )
            offenders.push(full);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
