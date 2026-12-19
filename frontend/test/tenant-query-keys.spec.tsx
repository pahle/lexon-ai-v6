import { expect, test } from 'vitest';

const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const GLOBAL = new Set([
  'identity',
  'active-organization',
  'account',
  'organizations',
  'platform',
]);
// Track B baseline exceptions. This list is a ratchet: entries may be deleted
// as call sites migrate to tenantKey/chat builders, but never added to.
const EXCEPTIONS = new Set(
  [
    'app/(workspace)/library/[scope]/[kind]/documents/[documentId]/library-editor-client.tsx:library-editor',
    'app/(workspace)/matters/[id]/documents/[documentId]/page.tsx:matters',
    'app/(workspace)/matters/[id]/documents/[documentId]/versions/page.tsx:matters',
    'components/chat/quick-actions-manage.tsx:quick-actions',
    'components/chat/quick-actions-manage.tsx:workflows',
    'components/chat/quick-actions-pills.tsx:quick-actions',
    'components/library/copy-matter-dialog.tsx:library-copy-matters',
    'components/library/library-page.tsx:library',
    'components/library/preset-catalog.tsx:preset-copy-matters',
    'components/library/preset-catalog.tsx:library-presets',
    'components/matters/documents/document-page.tsx:documents',
    'components/matters/documents/document-versions-page.tsx:documents',
    'components/matters/matter-page.tsx:matters',
    'components/matters/matters-page.tsx:matters',
    'components/matters/members-dialog.tsx:matters',
    'components/settings/personal-export-settings.tsx:lifecycle',
    'components/settings/settings-matters.tsx:org-matters',
    'components/settings/settings-matters.tsx:matters',
    'components/shell/app-sidebar.tsx:matters',
    'components/skills/matter-pinned-skills-card.tsx:skills',
    'components/skills/skill-detail-page.tsx:skills',
    'components/skills/skills-page.tsx:skills',
    'components/tabular/tabular-review-page.tsx:tabular-review',
    'components/tabular/tabular-reviews-page.tsx:tabular-reviews',
    'components/workflows/workflow-detail-page.tsx:workflows',
    'components/workflows/workflows-page.tsx:workflows',
  ].map((entry) => entry),
);

test('query keys are tenant-keyed, builder-produced, global, or an enumerated shrinking exception', () => {
  const violations: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const match of text.matchAll(/queryKey:\s*\[\s*['"]([^'"]+)/g)) {
      const first = match[1]!;
      const rel = file.replace('../src/', '');
      if (first === 'tenant' || GLOBAL.has(first)) continue;
      if (EXCEPTIONS.has(`${rel}:${first}`)) continue;
      violations.push(`${rel}:${first}`);
    }
  }
  expect(violations).toEqual([]);
});
