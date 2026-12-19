import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

type Violation = {
  rule: 'palette' | 'hex' | 'rounded-xl' | 'page-h1';
  file: string;
  line: number;
  value: string;
};

const SOURCE_ROOT = join(process.cwd(), 'frontend/src');
const PALETTE =
  /\b(?:bg|text|border|ring|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;
const HEX_CLASS = /\[[^\]]*#[0-9a-fA-F]{3,8}[^\]]*\]/;
const INLINE_HEX =
  /(?:style\s*=|style:\s*|fill=|stroke=|color=)[^\n]*#[0-9a-fA-F]{3,8}\b/;

function stripComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function sourceFiles(root = SOURCE_ROOT): string[] {
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((name) => /\.(?:ts|tsx)$/.test(name))
    .map((name) => join(root, name))
    .sort();
}

function lineOf(source: string, index: number) {
  return source.slice(0, index).split('\n').length;
}

export function scanDesignDrift(source: string, file: string): Violation[] {
  const clean = stripComments(source);
  const violations: Violation[] = [];
  clean.split('\n').forEach((line, index) => {
    const palette = line.match(PALETTE);
    if (palette)
      violations.push({
        rule: 'palette',
        file,
        line: index + 1,
        value: palette[0],
      });
    const hex = line.match(HEX_CLASS) ?? line.match(INLINE_HEX);
    if (hex)
      violations.push({ rule: 'hex', file, line: index + 1, value: hex[0] });
    if (
      /\brounded-xl\b/.test(line) &&
      /components\/(?:ui|data-views|states|sharing)\//.test(file)
    )
      violations.push({
        rule: 'rounded-xl',
        file,
        line: index + 1,
        value: 'rounded-xl',
      });
  });
  for (const match of clean.matchAll(/<h1\b/g)) {
    const end = clean.indexOf('>', match.index ?? 0);
    const opening = clean.slice(match.index, end + 1);
    if (/font-serif/.test(opening) && /text-\[/.test(opening)) {
      violations.push({
        rule: 'page-h1',
        file,
        line: lineOf(clean, match.index ?? 0),
        value: 'hand-written serif h1',
      });
    }
  }
  return violations;
}

function scanTree() {
  return sourceFiles().flatMap((path) =>
    scanDesignDrift(readFileSync(path, 'utf8'), relative(process.cwd(), path)),
  );
}

const HEX_ALLOWLIST = [
  {
    file: 'frontend/src/components/auth/qr-code.tsx',
    value: '#111111',
    reason: 'QR artwork requires the fixed dark module color',
  },
  {
    file: 'frontend/src/components/chat/chat-search.tsx',
    value: '#4A1E23',
    reason: 'dark search-highlight color specified by LEX-DS-001',
  },
];

const TITLE_RECIPE_OWNERS = new Set([
  'frontend/src/components/ui/page-title.tsx',
  'frontend/src/components/states/status-page.tsx',
  'frontend/src/components/auth/auth-parts.tsx',
]);

// Parallel-track integration ratchet. Every entry is a pre-existing offender
// outside Track D ownership; remove the entry when its owner adopts the gate.
const INTEGRATION_EXCEPTIONS = [
  [
    'frontend/src/app/(workspace)/chats/page.tsx',
    67,
    'page-h1',
    'list title adoption belongs to the chats owner',
  ],
  [
    'frontend/src/app/(workspace)/library/[scope]/[kind]/documents/[documentId]/library-editor-client.tsx',
    88,
    'page-h1',
    'library error state adoption belongs to Track C',
  ],
  [
    'frontend/src/app/(workspace)/library/[scope]/[kind]/documents/[documentId]/library-editor-client.tsx',
    108,
    'page-h1',
    'library error state adoption belongs to Track C',
  ],
  [
    'frontend/src/components/library/library-page.tsx',
    808,
    'page-h1',
    'library error state adoption belongs to Track C',
  ],
  [
    'frontend/src/components/matters/documents/document-page.tsx',
    212,
    'page-h1',
    'document title adoption belongs to Track C',
  ],
  [
    'frontend/src/components/matters/matter-page.tsx',
    278,
    'page-h1',
    'matter title adoption belongs to Track C',
  ],
  [
    'frontend/src/components/settings/settings-dialog.tsx',
    44,
    'hex',
    'non-owned settings shadow values need owner review',
  ],
  [
    'frontend/src/components/skills/skill-detail-page.tsx',
    89,
    'page-h1',
    'skill unavailable state adoption belongs to Track B',
  ],
  [
    'frontend/src/components/skills/skill-detail-page.tsx',
    249,
    'page-h1',
    'skill record title adoption belongs to Track B',
  ],
  [
    'frontend/src/components/states/list-failure.tsx',
    22,
    'rounded-xl',
    'states-kit error row correction belongs to Track C',
  ],
  [
    'frontend/src/components/tabular/tabular-review-page.tsx',
    399,
    'page-h1',
    'tabular record title adoption belongs to Track B',
  ],
  [
    'frontend/src/components/ui/empty.tsx',
    9,
    'rounded-xl',
    'empty primitive correction belongs to Track C',
  ],
  [
    'frontend/src/components/workflows/workflow-detail-page.tsx',
    51,
    'page-h1',
    'workflow unavailable state adoption belongs to Track B',
  ],
  [
    'frontend/src/components/workflows/workflow-detail-page.tsx',
    180,
    'page-h1',
    'workflow title adoption belongs to Track B',
  ],
] as const;

function allowlisted(violation: Violation) {
  if (
    violation.rule === 'hex' &&
    HEX_ALLOWLIST.some(
      (entry) =>
        entry.file === violation.file && violation.value.includes(entry.value),
    )
  )
    return true;
  if (violation.rule === 'page-h1' && TITLE_RECIPE_OWNERS.has(violation.file))
    return true;
  return INTEGRATION_EXCEPTIONS.some(
    ([file, line, rule]) =>
      file === violation.file &&
      line === violation.line &&
      rule === violation.rule,
  );
}

const format = (violations: Violation[]) =>
  violations.map((v) => `${v.file}:${v.line} ${v.rule} ${v.value}`).join('\n');

test('the drift detector catches a planted offender before trusting the tree scan', () => {
  const planted = scanDesignDrift(
    `<div className="bg-red-500 text-[#aabbcc] rounded-xl" style={{ color: '#112233' }}><h1 className="font-serif text-[32px]">Bad</h1></div>`,
    'frontend/src/components/ui/planted.tsx',
  );
  expect(planted.map((v) => v.rule)).toEqual(
    expect.arrayContaining(['palette', 'hex', 'rounded-xl', 'page-h1']),
  );
});

test('frontend source has no design drift outside the reviewed integration exceptions', () => {
  expect(format(scanTree().filter((v) => !allowlisted(v)))).toBe('');
});
