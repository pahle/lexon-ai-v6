import { afterEach, expect, test, vi } from 'vitest';
import { act, useState } from 'react';
import { DataTable, type DataColumn } from '../../src/components/data-views';
import { render } from '../render';
import { a11yViolations, click, typeInto } from './helpers';
import { columns, people } from './fixture';

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const table = (extra = {}) => (
  <DataTable
    columns={columns}
    rows={people}
    getRowId={(p) => p.id}
    {...extra}
  />
);

test('semantic table with column headers and aria-sort only on the sorted column', async () => {
  const view = await render(
    table({ sort: { key: 'date', direction: 'descending' } }),
  );
  const heads = Array.from(view.container.querySelectorAll('th'));
  expect(heads.map((h) => h.textContent)).toContain('Record');
  expect(heads.every((h) => h.getAttribute('scope') === 'col')).toBe(true);
  const sorted = heads.filter((h) => h.hasAttribute('aria-sort'));
  expect(sorted).toHaveLength(1);
  expect(sorted[0]!.getAttribute('aria-sort')).toBe('descending');
  expect(sorted[0]!.textContent).toBe('Date');
  expect(view.container.querySelectorAll('tbody tr')).toHaveLength(4);
});

test('cells render identity, money, number alignment', async () => {
  const view = await render(table());
  expect(view.container.textContent).toContain('Rp 1.250.000');
  expect(view.container.textContent).toContain('ayu@hukum-nusantara.co.id');
  expect(view.container.querySelector('td.text-right')).not.toBeNull();
});

test('whole-row open calls onOpen; inner buttons do not', async () => {
  const onOpen = vi.fn();
  const view = await render(table({ onOpen }));
  await click(view.container.querySelectorAll('tbody tr')[1]!);
  expect(onOpen).toHaveBeenCalledWith(people[1]);
  const inner = document.createElement('button');
  view.container
    .querySelectorAll('tbody tr')[0]!
    .querySelector('td')!
    .append(inner);
  await click(inner);
  expect(onOpen).toHaveBeenCalledOnce();
});

function mockWidth(width: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        this.cb(
          [{ target, contentRect: { width } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

test('mobile rows below the breakpoint', async () => {
  mockWidth(400);
  const view = await render(table());
  expect(view.container.querySelector('table')?.getAttribute('role')).toBe(
    'list',
  );
  const rows = view.container.querySelectorAll('[data-slot="data-mobile-row"]');
  expect(rows).toHaveLength(4);
  expect(rows[0]!.textContent).toContain('Ayu Wardani');
});

test('table above the breakpoint', async () => {
  mockWidth(900);
  const view = await render(table());
  expect(view.container.querySelector('table')).not.toBeNull();
  expect(
    view.container.querySelector('[data-slot="data-mobile-row"]'),
  ).toBeNull();
});

{
  test(`a11y rules clean `, async () => {
    await render(table({ onOpen: vi.fn() }));
    await act(async () => {});
    expect(a11yViolations()).toEqual([]);
  });
}

test('the row-action control opens a row in table and mobile presentations', async () => {
  const onOpen = vi.fn();
  const view = await render(table({ onOpen }));
  const row = view.container.querySelectorAll('tbody tr')[2]!;
  expect(row.getAttribute('tabindex')).toBeNull();
  expect(row.getAttribute('aria-label')).toBeNull();
  await click(row.querySelector('[aria-label="Open row"]')!);
  expect(onOpen).toHaveBeenCalledWith(people[2]);
  await view.unmount();
  mockWidth(400);
  const mobile = await render(table({ onOpen }));
  const item = mobile.container.querySelector('[data-slot="data-mobile-row"]')!;
  expect(item.getAttribute('tabindex')).toBeNull();
  await click(item.querySelector('[aria-label="Open row"]')!);
  expect(onOpen).toHaveBeenCalledTimes(2);
});

test('the measured data-view breakpoint is exactly the specified 768px', async () => {
  mockWidth(767);
  const mobile = await render(table());
  expect(mobile.container.querySelector('table')?.getAttribute('role')).toBe(
    'list',
  );
  await mobile.unmount();
  vi.unstubAllGlobals();
  mockWidth(768);
  const desktop = await render(table());
  expect(desktop.container.querySelector('table')).not.toBeNull();
});

test('openable rows expose a real row-action control instead of a focusable plain row', async () => {
  const onOpen = vi.fn();
  const view = await render(table({ onOpen }));
  const row = view.container.querySelectorAll('tbody tr')[1]!;
  expect(row.getAttribute('tabindex')).toBeNull();
  expect(row.getAttribute('aria-label')).toBeNull();
  const action = row.querySelector(
    'button[aria-label="Open row"], a[aria-label="Open row"]',
  ) as HTMLElement | null;
  expect(action, 'a real open control exists inside the row').toBeTruthy();
  await click(action!);
  expect(onOpen).toHaveBeenCalledWith(people[1]);
});

test('non-openable rows have no row-action control', async () => {
  const view = await render(
    table({
      onOpen: vi.fn(),
      isOpenable: (p: (typeof people)[number]) => p.id !== 'p1',
    }),
  );
  const first = view.container.querySelectorAll('tbody tr')[0]!;
  expect(first.querySelector('[aria-label="Open row"]')).toBeNull();
  expect(first.querySelectorAll('tbody tr')).toHaveLength(0);
});

test('crossing the responsive breakpoint preserves a stateful first-cell editor when the mobile row reuses it', async () => {
  let notifyWidth: ((width: number) => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        notifyWidth = (width) =>
          this.cb(
            [{ target, contentRect: { width } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        notifyWidth(900);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  function DraftEditor() {
    const [value, setValue] = useState('');
    return (
      <input
        aria-label="Draft folder name"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    );
  }
  const responsiveColumns: DataColumn<{ id: string }>[] = [
    { key: 'name', header: 'Name', cell: () => <DraftEditor /> },
  ];
  const view = await render(
    <DataTable
      columns={responsiveColumns}
      rows={[{ id: 'row-1' }]}
      getRowId={(row) => row.id}
      mobileRow={() => ({ title: responsiveColumns[0]!.cell({ id: 'row-1' }) })}
    />,
  );
  const before = view.container.querySelector('input') as HTMLInputElement;
  await typeInto(before, 'Exhibits draft');
  expect(before.value).toBe('Exhibits draft');
  await act(async () => notifyWidth?.(400));
  const after = view.container.querySelector('input') as HTMLInputElement;
  expect(after.value).toBe('Exhibits draft');
  expect(after).toBe(before);
});
