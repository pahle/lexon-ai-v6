import { afterEach, expect, test, vi } from 'vitest';
import { DataTable } from '../../src/components/data-views';
import { render } from '../render';
import { columns, people } from './fixture';

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function viewport(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width < 768,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function containerWidth(width: number) {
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

const table = () => (
  <DataTable columns={columns} rows={people} getRowId={(p) => p.id} />
);

test('a 768px viewport is the desktop table', async () => {
  viewport(768);
  const view = await render(table());
  expect(view.container.querySelector('table')?.getAttribute('role')).toBe(
    'table',
  );
  expect(
    view.container.querySelector('[data-slot="data-mobile-row"]'),
  ).toBeNull();
});

test('a 767px viewport uses mobile rows', async () => {
  viewport(767);
  const view = await render(table());
  expect(view.container.querySelector('table')?.getAttribute('role')).toBe(
    'list',
  );
  expect(
    view.container.querySelectorAll('[data-slot="data-mobile-row"]'),
  ).toHaveLength(people.length);
});

test('a narrow container inside a 768px viewport remains the desktop table', async () => {
  viewport(768);
  containerWidth(500);
  const view = await render(table());
  expect(view.container.querySelector('table')?.getAttribute('role')).toBe(
    'table',
  );
  expect(
    view.container.querySelector('[data-slot="data-mobile-row"]'),
  ).toBeNull();
});

test('the data-views kit does not use the forbidden sm breakpoint classes', () => {
  const sources = import.meta.glob<string>(
    '../../src/components/data-views/**/*.tsx',
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  );
  for (const [file, source] of Object.entries(sources))
    expect(source, file).not.toMatch(/(^|[\s"'])max?sm:/);
});
