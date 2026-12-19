import { act } from 'react';
import { expect, it } from 'vitest';
import { ChatSearchActivityRow } from '../src/components/chat/search-activity';
import { render, settle } from './render';

const operationId = '55555555-5555-4555-8555-555555555555';
const base = {
  operationId,
  scopeLabel: 'matter' as const,
  matchCount: 12,
  coverage: {
    total: 14,
    indexed: 11,
    pending: 2,
    failed: 1,
    ocr_incomplete: 1,
  },
  armStats: { fullText: 9, trigram: 5, merged: 12 },
  errorCategory: null,
  queryText: 'wanprestasi termin KUHPer Pasal 1266',
  interpretation: {
    keywordCount: 3,
    articleReferenceCount: 1,
    expansions: [
      {
        source: 'KUHPer',
        abbreviation: 'KUHPer',
        expansion: 'kitab undang-undang hukum perdata',
      },
    ],
    truncatedExpansions: 0,
  },
};

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

it('renders the collapsed r22 search row as one plain muted line with the match count in foreground weight', async () => {
  const view = await render(<ChatSearchActivityRow activity={base} />);
  const row = view.container.querySelector('[data-search-activity]');
  expect(row).toBeTruthy();
  expect(row?.textContent).toContain('Searched matter documents:');
  expect(row?.textContent).toContain('12 matches');
  expect(row?.className).toContain('text-muted-foreground');
  expect(row?.querySelector('b,strong')?.className).toContain(
    'text-foreground',
  );
  expect(row?.querySelector('svg')).toBeTruthy();
  await view.unmount();
});


it('reads the C1 document-array coverage shape and reports newer processing versions separately', async () => {
  const view = await render(
    <ChatSearchActivityRow
      activity={{
        ...base,
        coverage: {
          totalDocuments: 12,
          searchedDocuments: 9,
          processing: [
            { documentId: operationId, displayName: 'processing.pdf' },
            { documentId: operationId, displayName: 'processing-2.pdf' },
          ],
          failed: [{ documentId: operationId, displayName: 'failed.pdf' }],
          ocrIncomplete: [{ documentId: operationId, displayName: 'scan.pdf' }],
          newerProcessing: [
            { documentId: operationId, displayName: 'versioned.pdf' },
          ],
        } as never,
      }}
    />,
  );
  await click(view.container.querySelector('[data-search-activity]')!);
  const detail = view.container.querySelector('[data-search-activity-detail]');
  expect(detail?.textContent).toContain('9 of 12 documents');
  expect(detail?.textContent).toContain('Still indexing');
  expect(detail?.textContent).toContain('2');
  expect(detail?.textContent).toContain('Failed to index');
  expect(detail?.textContent).toContain('OCR-incomplete');
  expect(detail?.textContent).toContain('Newer versions processing');
  expect(detail?.textContent).toContain('1');
  expect(detail?.textContent).not.toContain('0 of 0 documents');
  await view.unmount();
});

it('warns with counts derived from the C1 coverage arrays', async () => {
  const view = await render(
    <ChatSearchActivityRow
      activity={{
        ...base,
        matchCount: 0,
        coverage: {
          totalDocuments: 4,
          searchedDocuments: 1,
          processing: [
            { documentId: operationId, displayName: 'processing.pdf' },
            { documentId: operationId, displayName: 'processing-2.pdf' },
          ],
          failed: [{ documentId: operationId, displayName: 'failed.pdf' }],
          ocrIncomplete: [],
          newerProcessing: [],
        } as never,
      }}
    />,
  );
  expect(view.container.querySelector('[data-coverage-warning]')?.textContent).toBe(
    '3 of 4 documents are not yet searchable — 2 still indexing, 1 failed.',
  );
  await view.unmount();
});

it('expands to categorized field lists with arm statistics and coverage, never raw JSON or SQL', async () => {
  const view = await render(<ChatSearchActivityRow activity={base} />);
  await click(view.container.querySelector('[data-search-activity]')!);
  const detail = view.container.querySelector('[data-search-activity-detail]');
  expect(detail).toBeTruthy();
  expect(detail?.textContent).toContain('Scope');
  expect(detail?.textContent).toContain('Matter documents');
  expect(detail?.textContent).toContain('Query');
  expect(detail?.textContent).toContain('wanprestasi termin KUHPer Pasal 1266');
  expect(detail?.textContent).toContain('Interpreted as');
  expect(detail?.textContent).toContain('3 keywords + 1 article reference');
  expect(detail?.textContent).toContain(
    '“KUHPer” widened to “kitab undang-undang hukum perdata”',
  );
  expect(detail?.textContent).toContain('Keyword matches');
  expect(detail?.textContent).toContain('Citation-pattern matches');
  expect(detail?.textContent).toContain('After merging duplicates');
  expect(detail?.textContent).toContain('Indexed');
  expect(detail?.textContent).toContain('11 of 14 documents');
  expect(detail?.textContent).toContain('Still indexing');
  expect(detail?.textContent).toContain('Failed to index');
  expect(detail?.textContent).toContain('OCR-incomplete');
  expect(detail?.textContent).not.toContain('SELECT');
  expect(detail?.textContent).not.toContain('{');
  await view.unmount();
});

it('renders zero-coverage honesty as a separate warning-toned line', async () => {
  const view = await render(
    <ChatSearchActivityRow
      activity={{
        ...base,
        matchCount: 0,
        coverage: {
          total: 14,
          indexed: 11,
          pending: 2,
          failed: 1,
          ocr_incomplete: 0,
        },
      }}
    />,
  );
  expect(view.container.textContent).toContain('No matches');
  const warning = view.container.querySelector('[data-coverage-warning]');
  expect(warning).toBeTruthy();
  expect(warning?.textContent).toBe(
    '3 of 14 documents are not yet searchable — 2 still indexing, 1 failed.',
  );
  expect(warning?.className).toContain('text-(--lexon-warning)');
  await view.unmount();
});

it.each([
  {
    name: '1 of 1',
    total: 1,
    unavailable: 1,
    expected:
      '1 of 1 document is not yet searchable — 1 still indexing, 0 failed.',
  },
  {
    name: '1 of N',
    total: 3,
    unavailable: 1,
    expected:
      '1 of 3 documents is not yet searchable — 1 still indexing, 0 failed.',
  },
  {
    name: 'N of 1',
    total: 1,
    unavailable: 2,
    expected:
      '2 of 1 document are not yet searchable — 2 still indexing, 0 failed.',
  },
  {
    name: 'N of M',
    total: 3,
    unavailable: 2,
    expected:
      '2 of 3 documents are not yet searchable — 2 still indexing, 0 failed.',
  },
])(
  'agrees the zero-coverage subject and document count for $name',
  async ({ total, unavailable, expected }) => {
    const view = await render(
      <ChatSearchActivityRow
        activity={{
          ...base,
          matchCount: 0,
          coverage: {
            total,
            indexed: 0,
            pending: unavailable,
            failed: 0,
            ocr_incomplete: 0,
          },
        }}
      />,
    );
    const warning = view.container.querySelector('[data-coverage-warning]');
    expect(warning).toBeTruthy();
    expect(warning?.textContent).toBe(expected);
    await view.unmount();
  },
);

it('does not claim absence proof when coverage is incomplete', async () => {
  const view = await render(
    <ChatSearchActivityRow activity={{ ...base, matchCount: 0 }} />,
  );
  expect(view.container.textContent).not.toContain('not in the documents');
  expect(view.container.textContent).not.toContain('does not contain');
  await view.unmount();
});
