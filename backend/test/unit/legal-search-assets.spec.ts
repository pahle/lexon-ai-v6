// F8 task 2 (spec S1): the checked-in abbreviation CSV is the single source
// of truth for both consumers of the legal abbreviation table — the postgres
// synonym file baked into the database image and the application-layer
// query-expansion table (task 4). Generation must be reproducible byte-for-byte
// so the two artifacts can never drift from the CSV or from each other.
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import {
  parseLegalAbbreviationCsv,
  renderSynonymFile,
  renderExpansionModule,
} from '../../../scripts/generate-legal-search-assets.mjs';

const csvUrl = new URL(
  '../../assets/search/legal-abbreviations.csv',
  import.meta.url,
);
const synUrl = new URL(
  '../../../infra/postgres/tsearch_data/lexon_legal.syn',
  import.meta.url,
);
const expansionUrl = new URL(
  '../../src/modules/documents/retrieval/legal-abbreviations.generated.ts',
  import.meta.url,
);

it('the CSV parses into the spec-mandated abbreviation set with nonempty expansions', async () => {
  const rows = parseLegalAbbreviationCsv(await readFile(csvUrl, 'utf8'));
  const abbreviations = rows.map((row) => row.abbreviation);
  // The brief's mandated set, exactly once each.
  for (const required of [
    'UU',
    'PP',
    'Perpres',
    'Perma',
    'Perda',
    'KUHPer',
    'KUHP',
    'KUHD',
    'PT',
    'CV',
    'RUPS',
    'OJK',
    'BI',
    'MA',
    'MK',
    'KY',
    'SE',
  ])
    expect(abbreviations).toContain(required);
  expect(new Set(abbreviations).size).toBe(abbreviations.length);
  for (const row of rows) {
    expect(row.abbreviation.trim().length).toBeGreaterThan(0);
    expect(row.expansion.trim().length).toBeGreaterThan(0);
  }
});

it('the checked-in synonym file is byte-identical to fresh generation from the CSV', async () => {
  const rows = parseLegalAbbreviationCsv(await readFile(csvUrl, 'utf8'));
  const regenerated = renderSynonymFile(rows);
  expect(await readFile(synUrl, 'utf8')).toBe(regenerated);
});

it('the checked-in expansion module is byte-identical to fresh generation from the CSV', async () => {
  const rows = parseLegalAbbreviationCsv(await readFile(csvUrl, 'utf8'));
  const regenerated = renderExpansionModule(rows);
  expect(await readFile(expansionUrl, 'utf8')).toBe(regenerated);
});

it('the synonym file carries exactly the single-token-expressible mappings', async () => {
  const rows = parseLegalAbbreviationCsv(await readFile(csvUrl, 'utf8'));
  const lines = renderSynonymFile(rows)
    .split('\n')
    .filter((line) => line.length > 0);
  const expressible = rows.filter((row) => !row.expansion.includes(' '));
  // Multiword expansions (peraturan pemerintah, perseroan terbatas, …) cannot
  // be expressed by the one-way single-token synonym template — the query-time
  // expansion layer owns those directions (spec S1 asymmetry settlement).
  expect(lines.length).toBe(expressible.length);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const [input, replacement] = line.split(/\s+/);
    const row = rows.find(
      (candidate) => candidate.abbreviation.toLowerCase() === input,
    );
    expect(row, `synonym input ${input} must come from the CSV`).toBeDefined();
    expect(replacement).toBe(row!.expansion);
    expect(replacement!.includes(' ')).toBe(false);
  }
  // The canonical case: uu -> undang-undang is single-token-expressible.
  expect(lines).toContain('uu undang-undang');
  // Multiword cases are structurally absent from the synonym file.
  for (const line of lines) {
    expect(line.startsWith('pp ')).toBe(false);
    expect(line.startsWith('pt ')).toBe(false);
  }
});

it('the expansion module carries every CSV row in both lookup directions', async () => {
  const source = await readFile(expansionUrl, 'utf8');
  const rows = parseLegalAbbreviationCsv(await readFile(csvUrl, 'utf8'));
  for (const row of rows) {
    expect(source).toContain(`abbreviation: '${row.abbreviation}'`);
    expect(source).toContain(`expansion: '${row.expansion}'`);
  }
});
