import { afterEach, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import type { TabularCell, TabularColumn, TabularRow } from '@lexon/contracts';
import { TabularGrid } from '../src/components/tabular/tabular-grid';
import { TabularColumnDialog } from '../src/components/tabular/tabular-column-dialog';
import { render, settle } from './render';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
  configurable: true,
  value: 1200,
});
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  value: 640,
});
HTMLElement.prototype.getBoundingClientRect = function getRect() {
  return {
    width: 1200,
    height: 640,
    top: 0,
    left: 0,
    right: 1200,
    bottom: 640,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
};

const ROW: TabularRow = {
  id: '22222222-2222-4222-8222-222222222222',
  reviewId: '11111111-1111-4111-8111-111111111111',
  position: 0,
  documentId: '77777777-7777-4777-8777-777777777777',
  documentVersionId: '44444444-4444-4444-8444-444444444444',
  documentLabel: 'Services agreement.pdf',
  documentProjectId: '88888888-8888-4888-8888-888888888888',
  libraryScope: null,
  libraryKind: null,
  version: 1,
};
const COLUMN: TabularColumn = {
  id: '33333333-3333-4333-8333-333333333333',
  reviewId: '11111111-1111-4111-8111-111111111111',
  position: 0,
  label: 'Notice period',
  question: 'What notice period applies?',
  outputType: 'text',
  options: null,
  modelOverride: null,
  version: 1,
};
const CELL: TabularCell = {
  rowId: ROW.id,
  columnId: COLUMN.id,
  status: 'done',
  value: { type: 'text', text: '30 days' },
  citations: [],
  verificationState: 'verified',
  manuallyEdited: false,
  manualNote: null,
  version: 1,
  updatedAt: '2026-12-16T10:00:00.000Z',
};

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
});

async function axeScan(element: HTMLElement) {
  const results = await axe.run(element, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations;
}

for (const dark of [false, true]) {
  const theme = dark ? 'dark' : 'light';
  it(`the keyboard-operable grid passes axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', dark);
    const view = await render(
      <TabularGrid
        rows={[ROW]}
        columns={[COLUMN]}
        cells={[CELL]}
        selected={null}
        onSelect={() => undefined}
        onEditColumn={() => undefined}
      />,
    );
    await settle();
    const violations = await axeScan(view.container);
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
    await view.unmount();
  });
}

it('the column dialog passes axe', async () => {
  const view = await render(
    <TabularColumnDialog
      column={COLUMN}
      staleCount={0}
      onClose={() => undefined}
      onSave={vi.fn(async () => undefined)}
    />,
  );
  await settle();
  const violations = await axeScan(document.body);
  expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  await view.unmount();
});
