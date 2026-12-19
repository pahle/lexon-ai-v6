import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('the data-views kit does not use the forbidden sm breakpoint classes', () => {
  const root = join(process.cwd(), 'frontend/src/components/data-views');
  const files = readdirSync(root, { recursive: true })
    .filter((name) => String(name).endsWith('.tsx'))
    .map((name) => join(root, String(name)));
  for (const file of files) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/(^|[\s"'])max?sm:/);
  }
});
