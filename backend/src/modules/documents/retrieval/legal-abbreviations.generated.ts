// GENERATED from backend/assets/search/legal-abbreviations.csv by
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
  {
    abbreviation: 'UU',
    expansion: 'undang-undang',
    abbreviationLower: 'uu',
    expansionTokens: ['undang-undang'],
    singleTokenExpressible: true,
  },
  {
    abbreviation: 'PP',
    expansion: 'peraturan pemerintah',
    abbreviationLower: 'pp',
    expansionTokens: ['peraturan', 'pemerintah'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'Perpres',
    expansion: 'peraturan presiden',
    abbreviationLower: 'perpres',
    expansionTokens: ['peraturan', 'presiden'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'Perma',
    expansion: 'peraturan mahkamah agung',
    abbreviationLower: 'perma',
    expansionTokens: ['peraturan', 'mahkamah', 'agung'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'Perda',
    expansion: 'peraturan daerah',
    abbreviationLower: 'perda',
    expansionTokens: ['peraturan', 'daerah'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'KUHPer',
    expansion: 'kitab undang-undang hukum perdata',
    abbreviationLower: 'kuhper',
    expansionTokens: ['kitab', 'undang-undang', 'hukum', 'perdata'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'KUHP',
    expansion: 'kitab undang-undang hukum pidana',
    abbreviationLower: 'kuhp',
    expansionTokens: ['kitab', 'undang-undang', 'hukum', 'pidana'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'KUHD',
    expansion: 'kitab undang-undang hukum dagang',
    abbreviationLower: 'kuhd',
    expansionTokens: ['kitab', 'undang-undang', 'hukum', 'dagang'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'PT',
    expansion: 'perseroan terbatas',
    abbreviationLower: 'pt',
    expansionTokens: ['perseroan', 'terbatas'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'CV',
    expansion: 'commanditaire vennootschap',
    abbreviationLower: 'cv',
    expansionTokens: ['commanditaire', 'vennootschap'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'RUPS',
    expansion: 'rapat umum pemegang saham',
    abbreviationLower: 'rups',
    expansionTokens: ['rapat', 'umum', 'pemegang', 'saham'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'OJK',
    expansion: 'otoritas jasa keuangan',
    abbreviationLower: 'ojk',
    expansionTokens: ['otoritas', 'jasa', 'keuangan'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'BI',
    expansion: 'bank indonesia',
    abbreviationLower: 'bi',
    expansionTokens: ['bank', 'indonesia'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'MA',
    expansion: 'mahkamah agung',
    abbreviationLower: 'ma',
    expansionTokens: ['mahkamah', 'agung'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'MK',
    expansion: 'mahkamah konstitusi',
    abbreviationLower: 'mk',
    expansionTokens: ['mahkamah', 'konstitusi'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'KY',
    expansion: 'komisi yudisial',
    abbreviationLower: 'ky',
    expansionTokens: ['komisi', 'yudisial'],
    singleTokenExpressible: false,
  },
  {
    abbreviation: 'SE',
    expansion: 'surat edaran',
    abbreviationLower: 'se',
    expansionTokens: ['surat', 'edaran'],
    singleTokenExpressible: false,
  },
];
