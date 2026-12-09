// F8 task 2 (spec S1): generates the two consumers of the checked-in
// abbreviation table backend/assets/search/legal-abbreviations.csv so they can
// never drift — the postgres synonym dictionary file baked into the database
// image (infra/postgres/tsearch_data/lexon_legal.syn) and the application-layer
// query-expansion table (backend/src/modules/documents/retrieval/
// legal-abbreviations.generated.ts). The outputs are committed; the byte-exact
// reproducibility proof lives in backend/test/unit/legal-search-assets.spec.ts.
// Run with `node scripts/generate-legal-search-assets.mjs` after the CSV changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const csvPath = resolve(root, 'backend/assets/search/legal-abbreviations.csv');
const synPath = resolve(root, 'infra/postgres/tsearch_data/lexon_legal.syn');
const expansionPath = resolve(
  root,
  'backend/src/modules/documents/retrieval/legal-abbreviations.generated.ts',
);

/** Parses the two-column abbreviation,expansion CSV. Lines are LF-terminated;
 * neither column may contain commas (legal expansions are plain words). */
export function parseLegalAbbreviationCsv(text) {
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  if (lines[0]?.trim() !== 'abbreviation,expansion')
    throw new Error('legal-abbreviations.csv must start with the header row');
  const rows = [];
  for (const line of lines.slice(1)) {
    const columns = line.trim().split(',');
    if (columns.length !== 2 || !columns[0] || !columns[1])
      throw new Error(`Invalid abbreviation row: ${line}`);
    rows.push({
      abbreviation: columns[0].trim(),
      expansion: columns[1].trim(),
    });
  }
  return rows;
}

/** The PostgreSQL synonym template file is whitespace-separated
 * `input replacement` lines (no colon — that is the thesaurus format), one
 * replacement token per input, case-folded because the dictionary is created
 * with the default CaseSensitive=false. Only single-token-expressible mappings
 * belong here: a multiword expansion (peraturan pemerintah, perseroan
 * terbatas) can never be emitted by the one-way synonym template, so those
 * rows are covered by the application query-expansion layer instead (spec S1
 * asymmetry settlement). */
export function renderSynonymFile(rows) {
  const lines = [];
  for (const row of rows) {
    if (row.expansion.includes(' ')) continue;
    lines.push(
      `${row.abbreviation.toLowerCase()} ${row.expansion.toLowerCase()}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function sqlQuoteFree(value) {
  if (!/^[a-z0-9 -]+$/i.test(value))
    throw new Error(`Expansion table values must stay simple words: ${value}`);
  return value;
}

/** The application-layer expansion table: every CSV row in both lookup
 * directions for the task-4 query-time expansion. Precomputes the lowercase
 * forms and expansion tokens so the retrieval layer never re-derives them. */
export function renderExpansionModule(rows) {
  const entries = rows.map((row) => {
    sqlQuoteFree(row.abbreviation);
    sqlQuoteFree(row.expansion);
    const tokens = row.expansion.toLowerCase().split(/\s+/);
    return [
      '  {',
      `    abbreviation: '${row.abbreviation}',`,
      `    expansion: '${row.expansion}',`,
      `    abbreviationLower: '${row.abbreviation.toLowerCase()}',`,
      `    expansionTokens: [${tokens.map((token) => `'${token}'`).join(', ')}],`,
      `    singleTokenExpressible: ${!row.expansion.includes(' ')},`,
      '  },',
    ].join('\n');
  });
  return `// GENERATED from backend/assets/search/legal-abbreviations.csv by
// scripts/generate-legal-search-assets.mjs — do not edit by hand. The byte-exact
// reproducibility proof is backend/test/unit/legal-search-assets.spec.ts.
// F8 spec S1: query-time expansion covers the directions the index-side
// synonym template structurally cannot — multiword expansions and the
// expansion-to-abbreviation direction.

export interface LegalAbbreviationEntry {
  /** The canonical citation form as authored in the CSV (e.g. 'UU'). */
  readonly abbreviation: string;
  /** The full legal form (e.g. 'undang-undang'). */
  readonly expansion: string;
  readonly abbreviationLower: string;
  /** Whitespace-split lowercase expansion, precomputed for OR-group assembly. */
  readonly expansionTokens: readonly string[];
  /** True when the expansion is one lexeme and the index-side synonym
   * dictionary already maps the abbreviation onto it. */
  readonly singleTokenExpressible: boolean;
}

export const LEGAL_ABBREVIATIONS: readonly LegalAbbreviationEntry[] = [
${entries.join('\n')}
];
`;
}

export function generateLegalSearchAssets() {
  const rows = parseLegalAbbreviationCsv(readFileSync(csvPath, 'utf8'));
  writeFileSync(synPath, renderSynonymFile(rows));
  writeFileSync(expansionPath, renderExpansionModule(rows));
  return rows.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const count = generateLegalSearchAssets();
  console.log(
    `generated lexon_legal.syn + expansion module from ${count} rows`,
  );
}
