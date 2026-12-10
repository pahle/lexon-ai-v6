export interface LegalAbbreviationRow {
  abbreviation: string;
  expansion: string;
}

export function parseLegalAbbreviationCsv(text: string): LegalAbbreviationRow[];
export function renderSynonymFile(
  rows: readonly LegalAbbreviationRow[],
): string;
export function renderExpansionModule(
  rows: readonly LegalAbbreviationRow[],
): string;
export function generateLegalSearchAssets(): Promise<void>;
