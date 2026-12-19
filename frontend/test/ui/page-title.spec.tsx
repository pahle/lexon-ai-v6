import { afterEach, expect, test, vi } from 'vitest';
import { DataListPage, RecordHeader } from '../../src/components/data-views';
import { PageHeader } from '../../src/components/shell/page-header';
import { PageTitle } from '../../src/components/ui/page-title';
import { render } from '../render';
import tabularNewReviewSource from '../../src/components/tabular/tabular-new-review-page.tsx?raw';

vi.mock('next/navigation', () => ({ usePathname: () => '/matters' }));

afterEach(() => {
  document.body.innerHTML = '';
});

const classes = (el: Element | null) =>
  new Set((el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));

test('PageTitle exposes the page and record recipes', async () => {
  const view = await render(
    <>
      <PageTitle variant="page">Matters</PageTitle>
      <PageTitle variant="record">Matter one</PageTitle>
    </>,
  );
  const [page, record] = Array.from(view.container.querySelectorAll('h1')) as [
    HTMLHeadingElement,
    HTMLHeadingElement,
  ];
  expect(page.getAttribute('data-slot')).toBe('page-title');
  expect(page.getAttribute('data-variant')).toBe('page');
  expect([...classes(page)]).toEqual(
    expect.arrayContaining([
      'font-serif',
      'text-[32px]',
      'leading-[normal]',
      'font-normal',
      'tracking-[-0.005em]',
    ]),
  );
  expect(record.getAttribute('data-variant')).toBe('record');
  expect([...classes(record)]).toEqual(
    expect.arrayContaining([
      'font-serif',
      'text-[26px]',
      'leading-[1.15]',
      'font-normal',
      'tracking-[-0.005em]',
      'md:text-[30px]',
    ]),
  );
});

test('list, shell, and record headers use the PageTitle primitive', async () => {
  const view = await render(
    <>
      <DataListPage title="Accounts">body</DataListPage>
      <PageHeader title="Members" />
      <RecordHeader
        backHref="/accounts"
        backLabel="Accounts"
        initials="AW"
        title="Ayu"
      />
    </>,
  );
  const titles = Array.from(view.container.querySelectorAll('h1'));
  expect(titles.map((h) => h.getAttribute('data-slot'))).toEqual([
    'page-title',
    'page-title',
    'page-title',
  ]);
  expect(titles.map((h) => h.getAttribute('data-variant'))).toEqual([
    'page',
    'page',
    'record',
  ]);
});

test('the new tabular review page uses PageTitle instead of a hand-written h1', () => {
  const source = tabularNewReviewSource;
  expect(source).toContain('<PageTitle');
  expect(source).not.toMatch(/<h1 className="font-serif text-\[32px\]/);
});
