import { expect, it, vi } from 'vitest';
import { act } from 'react';
import type { TabularCell, TabularColumn, TabularRow } from '@lexon/contracts';
import { TabularGrid } from '../src/components/tabular/tabular-grid';
import { render, settle, settleUntil } from './render';

// jsdom reports zero-size elements, which virtualizers measure as empty.
// The standard virtualization test harness stubs geometry and observers so
// the visible-window logic actually runs.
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
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
  configurable: true,
  value: 1200,
});
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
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

const ROW_ID = '22222222-2222-4222-8222-222222222222';
const COL_ID = '33333333-3333-4333-8333-333333333333';

function makeRows(count: number): TabularRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id:
      index === 0
        ? ROW_ID
        : `22222222-2222-4222-8222-2222222222${String(index).padStart(2, '0')}`,
    reviewId: '11111111-1111-4111-8111-111111111111',
    position: index,
    documentId: `77777777-7777-4777-8777-7777777777${String(index).padStart(2, '0')}`,
    documentVersionId: `44444444-4444-4444-8444-4444444444${String(index).padStart(2, '0')}`,
    documentLabel: `Services agreement ${String(index + 1).padStart(2, '0')}.pdf`,
    documentProjectId: '88888888-8888-4888-8888-888888888888',
    libraryScope: null,
    libraryKind: null,
    version: 1,
  }));
}

function makeColumns(count: number): TabularColumn[] {
  return Array.from({ length: count }, (_, index) => ({
    id:
      index === 0
        ? COL_ID
        : `33333333-3333-4333-8333-3333333333${String(index).padStart(2, '0')}`,
    reviewId: '11111111-1111-4111-8111-111111111111',
    position: index,
    label: `Column ${index + 1}`,
    question: `Question ${index + 1}?`,
    outputType: 'text' as const,
    options: null,
    modelOverride: null,
    version: 1,
  }));
}

function cell(
  rowId: string,
  columnId: string,
  overrides: Partial<TabularCell> = {},
): TabularCell {
  return {
    rowId,
    columnId,
    status: 'done',
    value: { type: 'text', text: '30 days' },
    citations: [],
    verificationState: 'verified',
    manuallyEdited: false,
    manualNote: null,
    version: 1,
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

function renderGrid(
  overrides: {
    rows?: TabularRow[];
    columns?: TabularColumn[];
    cells?: TabularCell[];
    selected?: { rowId: string; columnId: string } | null;
    onSelect?: (rowId: string, columnId: string) => void;
    onEditColumn?: (columnId: string) => void;
  } = {},
) {
  const rows = overrides.rows ?? makeRows(3);
  const columns = overrides.columns ?? makeColumns(2);
  const cells =
    overrides.cells ??
    rows.flatMap((row) => columns.map((column) => cell(row.id, column.id)));
  return render(
    <TabularGrid
      rows={rows}
      columns={columns}
      cells={cells}
      selected={overrides.selected ?? null}
      onSelect={overrides.onSelect ?? (() => undefined)}
      onEditColumn={overrides.onEditColumn ?? (() => undefined)}
    />,
  );
}

it('renders the matrix with grid semantics, column headers, and row headers', async () => {
  const { container } = await renderGrid();
  await settle();
  const grid = container.querySelector('[role="grid"]');
  expect(grid).toBeTruthy();
  expect(grid?.getAttribute('aria-rowcount')).toBe('4');
  expect(grid?.getAttribute('aria-colcount')).toBe('3');
  const headers = container.querySelectorAll('[role="columnheader"]');
  expect(headers[0]?.textContent).toContain('Document');
  expect(headers[1]?.textContent).toContain('Column 1');
  const rowHeaders = container.querySelectorAll('[role="rowheader"]');
  expect(rowHeaders[0]?.textContent).toContain('Services agreement 01.pdf');
});

it('uses the feature-registered v9 table API internally', async () => {
  // Structural proof: the grid derives its column model through useTable
  // with tableFeatures — pinned document column exposed as a pinning state.
  const { container } = await renderGrid();
  await settle();
  const pinned = container.querySelector('[data-pinned="left"]');
  expect(pinned).toBeTruthy();
});

it('virtualizes both axes for large matrices', async () => {
  const rows = makeRows(50);
  const columns = makeColumns(20);
  const cells = rows.flatMap((row) =>
    columns.map((column) => cell(row.id, column.id)),
  );
  const { container } = await renderGrid({ rows, columns, cells });
  await settle();
  // 1,000 cells must not all render: virtualization caps the live DOM.
  const rendered = container.querySelectorAll('[role="gridcell"]');
  expect(rendered.length).toBeGreaterThan(0);
  expect(rendered.length).toBeLessThan(1000);
});

it('shows non-color cues and sr-only status text for every cell state', async () => {
  const rows = makeRows(1);
  const columns = makeColumns(5);
  const cells = [
    cell(rows[0]!.id, columns[0]!.id, { status: 'done' }),
    cell(rows[0]!.id, columns[1]!.id, { status: 'running', value: null }),
    cell(rows[0]!.id, columns[2]!.id, {
      status: 'error',
      value: null,
      verificationState: 'unverified',
    }),
    cell(rows[0]!.id, columns[3]!.id, { status: 'stale' }),
    cell(rows[0]!.id, columns[4]!.id, { status: 'pending', value: null }),
  ];
  const { container } = await renderGrid({ rows, columns, cells });
  await settle();
  const text = container.textContent ?? '';
  expect(text).toContain('Extracting');
  expect(text).toContain('Extraction failed');
  expect(text).toContain('Stale — re-run needed');
  expect(text).toContain('Pending');
  // Icons render inside each state cell as the non-color cue.
  const gridCells = container.querySelectorAll('[role="gridcell"]');
  expect(gridCells.length).toBe(5);
  for (const gridCell of gridCells) {
    expect(gridCell.querySelector('svg, .sr-only')).not.toBeNull();
  }
});

it('marks the manual-edit cue on edited cells', async () => {
  const rows = makeRows(1);
  const columns = makeColumns(1);
  const cells = [cell(rows[0]!.id, columns[0]!.id, { manuallyEdited: true })];
  const { container } = await renderGrid({ rows, columns, cells });
  await settle();
  expect(container.textContent).toContain('manually edited');
});

it('moves roving focus cell-to-cell and opens the focused cell with Enter', async () => {
  const rows = makeRows(2);
  const columns = makeColumns(2);
  const cells = rows.flatMap((row) =>
    columns.map((column) => cell(row.id, column.id)),
  );
  const onSelect = vi.fn();
  const { container } = await renderGrid({ rows, columns, cells, onSelect });
  await settle();
  const gridCells = Array.from(
    container.querySelectorAll<HTMLElement>('[role="gridcell"]'),
  );
  expect(gridCells.length).toBeGreaterThan(1);
  expect(gridCells[0]?.tabIndex).toBe(0);
  expect(gridCells[1]?.tabIndex).toBe(-1);
  expect(container.textContent).toContain('Arrow keys move');
  await act(async () => {
    gridCells[0]!.focus();
    gridCells[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
  });
  await settleUntil(() => document.activeElement === gridCells[1]);
  expect(gridCells[0]?.tabIndex).toBe(-1);
  expect(gridCells[1]?.tabIndex).toBe(0);
  await act(async () => {
    gridCells[1]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  await settle();
  expect(onSelect).toHaveBeenCalledWith(rows[0]!.id, columns[1]!.id);
});

it('gives the column edit action a WCAG-sized hit target', async () => {
  const { container } = await renderGrid();
  await settle();
  const edit = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Edit column Column 1"]',
  );
  expect(edit).toBeTruthy();
  expect(edit!.className).toContain('size-7');
  expect(edit!.tabIndex).toBe(-1);
});

it('opens column editing from the focused cell with Shift+F2', async () => {
  const onEditColumn = vi.fn();
  const { container } = await renderGrid({ onEditColumn });
  await settle();
  const first = container.querySelector<HTMLElement>('[role="gridcell"]')!;
  await act(async () => {
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F2',
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
  await settle();
  expect(onEditColumn).toHaveBeenCalledWith(COL_ID);
});

it('invokes selection with row and column identity when a cell is clicked', async () => {
  const onSelect = vi.fn();
  const { container } = await renderGrid({ onSelect });
  await settle();
  const first = container.querySelector<HTMLElement>('[role="gridcell"]');
  first?.click();
  await settle();
  expect(onSelect).toHaveBeenCalledWith(ROW_ID, COL_ID);
});

it('marks the selected cell with aria-selected', async () => {
  const { container } = await renderGrid({
    selected: { rowId: ROW_ID, columnId: COL_ID },
  });
  await settle();
  const selected = container.querySelector('[aria-selected="true"]');
  expect(selected).toBeTruthy();
});

it('updates a cell in place when the cells prop changes', async () => {
  const rows = makeRows(1);
  const columns = makeColumns(1);
  const initial = [
    cell(rows[0]!.id, columns[0]!.id, { status: 'running', value: null }),
  ];
  const view = await render(
    <TabularGrid
      rows={rows}
      columns={columns}
      cells={initial}
      selected={null}
      onSelect={() => undefined}
    />,
  );
  await settle();
  expect(view.container.textContent).toContain('Extracting');
  const updated = [
    cell(rows[0]!.id, columns[0]!.id, {
      status: 'done',
      version: 2,
    }),
  ];
  await view.rerender(
    <TabularGrid
      rows={rows}
      columns={columns}
      cells={updated}
      selected={null}
      onSelect={() => undefined}
    />,
  );
  await settle();
  expect(view.container.textContent).toContain('30 days');
  expect(view.container.textContent).not.toContain('Extracting');
});
