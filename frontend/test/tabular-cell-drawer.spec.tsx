import { afterEach, expect, it, vi } from 'vitest';
import type { TabularCell, TabularColumn, TabularRow } from '@lexon/contracts';
import { TabularCellDrawer } from '../src/components/tabular/tabular-cell-drawer';
import { render, settleUntil } from './render';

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
  reviewId: ROW.reviewId,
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

const originalWidth = window.innerWidth;

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: originalWidth,
  });
  document.body.innerHTML = '';
});

it('uses the modal Sheet primitive for the cell drawer on narrow screens', async () => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 500,
  });
  const view = await render(
    <TabularCellDrawer
      cell={CELL}
      row={ROW}
      column={COLUMN}
      onClose={() => undefined}
      onSaveEdit={vi.fn(async () => undefined)}
    />,
  );
  await settleUntil(
    () => document.body.querySelector('[data-slot="sheet-content"]') !== null,
  );
  expect(
    document.body
      .querySelector('[data-slot="sheet-content"]')
      ?.getAttribute('aria-label'),
  ).toBe('Cell detail');
  expect(view.container.querySelector('aside')).toBeNull();
  await view.unmount();
});
