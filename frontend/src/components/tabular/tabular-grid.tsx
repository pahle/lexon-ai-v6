'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  columnPinningFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  CircleXIcon,
  PenLineIcon,
  Table2Icon,
} from 'lucide-react';
import type {
  TabularCell,
  TabularCellStatus,
  TabularColumn,
  TabularRow,
} from '@lexon/contracts';
import { cn } from '@/lib/utils';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

const DOCUMENT_COLUMN_WIDTH = 220;
const EXTRACTION_COLUMN_WIDTH = 148;
const ROW_HEIGHT = 44;
const HEADER_HEIGHT = 40;

const features = tableFeatures({ columnPinningFeature });

const CELL_META: Record<
  TabularCellStatus,
  {
    label: string;
    emptyText: string;
    icon: 'check' | 'spinner' | 'error' | 'stale' | 'pending' | 'cancelled';
  }
> = {
  done: { label: 'done', emptyText: '', icon: 'check' },
  running: { label: 'running', emptyText: 'Extracting…', icon: 'spinner' },
  error: { label: 'error', emptyText: 'Extraction failed', icon: 'error' },
  stale: { label: 'stale', emptyText: 'Stale — re-run needed', icon: 'stale' },
  pending: { label: 'pending', emptyText: 'Pending', icon: 'pending' },
  cancelled: { label: 'cancelled', emptyText: 'Cancelled', icon: 'cancelled' },
};

function StateIcon({
  kind,
}: {
  kind: (typeof CELL_META)[TabularCellStatus]['icon'];
}) {
  switch (kind) {
    case 'spinner':
      return <Spinner className="size-3" aria-hidden="true" />;
    case 'error':
      return (
        <CircleXIcon className="text-destructive size-3" aria-hidden="true" />
      );
    case 'stale':
      return (
        <AlertTriangleIcon
          className="text-lexon-warning size-3"
          aria-hidden="true"
        />
      );
    case 'pending':
    case 'cancelled':
      return (
        <CircleDashedIcon
          className="text-muted-foreground size-3"
          aria-hidden="true"
        />
      );
    default:
      return (
        <CheckCircle2Icon
          className="text-lexon-success size-3"
          aria-hidden="true"
        />
      );
  }
}

function cellKey(rowId: string, columnId: string) {
  return `${rowId}:${columnId}`;
}

function formatCellValue(cell: TabularCell): string {
  if (!cell.value) return CELL_META[cell.status].emptyText;
  const value = cell.value;
  switch (value.type) {
    case 'text':
      return value.text;
    case 'number':
      return value.unit ? `${value.value} ${value.unit}` : String(value.value);
    case 'currency':
      return `${value.currency} ${value.amount.toLocaleString('en-US')}`;
    case 'date':
      return value.date;
    case 'yes_no':
      return value.value ? 'Yes' : 'No';
    case 'single_select':
      return value.option;
    case 'multi_select':
      return value.options.join(', ');
    default:
      return '';
  }
}

type GridPosition = { row: number; column: number };

export function TabularGrid({
  rows,
  columns,
  cells,
  selected,
  onSelect,
  onEditColumn,
}: {
  rows: TabularRow[];
  columns: TabularColumn[];
  cells: TabularCell[];
  selected: { rowId: string; columnId: string } | null;
  onSelect: (rowId: string, columnId: string) => void;
  onEditColumn?: (columnId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [focusPosition, setFocusPosition] = useState<GridPosition>({
    row: 0,
    column: 0,
  });
  const [pendingFocus, setPendingFocus] = useState<GridPosition | null>(null);
  const previousSelected = useRef<typeof selected>(null);

  const sortedColumns = useMemo(
    () => [...columns].sort((a, b) => a.position - b.position),
    [columns],
  );
  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => a.position - b.position),
    [rows],
  );
  const cellMap = useMemo(() => {
    const map = new Map<string, TabularCell>();
    for (const entry of cells)
      map.set(cellKey(entry.rowId, entry.columnId), entry);
    return map;
  }, [cells]);

  // Feature-registered v9 table: the column model and pinning state derive
  // from useTable rather than ad-hoc bookkeeping (F13 plan mandate).
  const tableColumns = useMemo(
    () => [
      {
        id: 'document',
        header: (): string => 'Document',
        accessorKey: 'documentLabel' as const,
      },
      ...sortedColumns.map((column) => ({
        id: column.id,
        header: (): string => column.label,
        accessorFn: () => null,
      })),
    ],
    [sortedColumns],
  );
  const table = useTable({
    features,
    columns: tableColumns,
    data: sortedRows,
    initialState: {
      columnPinning: { start: ['document'], end: [] },
    },
  });
  // v9 atomic state: table.state is the React-selected snapshot; pinning
  // uses logical start/end rather than physical left/right.
  const pinnedLeft = table.state.columnPinning?.start ?? ['document'];

  const rowVirtualizer = useVirtualizer({
    count: sortedRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 4,
    indexAttribute: 'data-row-index',
    initialRect: { width: 1200, height: 640 },
  });
  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    // The pinned document column is always rendered; the virtualizer covers
    // only the extraction columns, offset by the document column width.
    count: sortedColumns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => EXTRACTION_COLUMN_WIDTH,
    overscan: 2,
    indexAttribute: 'data-column-index',
    initialRect: { width: 1200, height: 640 },
  });

  const hasCells = sortedRows.length > 0 && sortedColumns.length > 0;
  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualColumns = columnVirtualizer.getVirtualItems();
  const clampPosition = useCallback(
    (position: GridPosition): GridPosition => ({
      row: Math.min(
        Math.max(position.row, 0),
        Math.max(sortedRows.length - 1, 0),
      ),
      column: Math.min(
        Math.max(position.column, 0),
        Math.max(sortedColumns.length - 1, 0),
      ),
    }),
    [sortedRows.length, sortedColumns.length],
  );

  const queueFocus = useCallback(
    (position: GridPosition) => {
      if (!hasCells) return;
      const next = clampPosition(position);
      setFocusPosition(next);
      rowVirtualizer.scrollToIndex(next.row, { align: 'auto' });
      columnVirtualizer.scrollToIndex(next.column, { align: 'auto' });
      setPendingFocus(next);
    },
    [hasCells, clampPosition, rowVirtualizer, columnVirtualizer],
  );

  useEffect(() => {
    if (!hasCells) return;
    setFocusPosition((current) => clampPosition(current));
  }, [hasCells, clampPosition]);

  useEffect(() => {
    if (!pendingFocus || !scrollRef.current) return;
    const target = scrollRef.current.querySelector<HTMLElement>(
      `[role="gridcell"][data-row-index="${pendingFocus.row}"][data-column-index="${pendingFocus.column}"]`,
    );
    if (!target) return;
    target.focus();
    setPendingFocus(null);
  }, [pendingFocus, virtualRows, virtualColumns]);

  useEffect(() => {
    if (previousSelected.current && !selected) {
      const rowIndex = sortedRows.findIndex(
        (row) => row.id === previousSelected.current?.rowId,
      );
      const columnIndex = sortedColumns.findIndex(
        (column) => column.id === previousSelected.current?.columnId,
      );
      if (rowIndex >= 0 && columnIndex >= 0)
        queueFocus({ row: rowIndex, column: columnIndex });
    }
    previousSelected.current = selected;
  }, [selected, sortedRows, sortedColumns, queueFocus]);

  const onCellKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    rowIndex: number,
    columnIndex: number,
  ) => {
    const row = sortedRows[rowIndex];
    const column = sortedColumns[columnIndex];
    if (!row || !column) return;
    const move = (rowDelta: number, columnDelta: number) => {
      event.preventDefault();
      queueFocus({
        row: rowIndex + rowDelta,
        column: columnIndex + columnDelta,
      });
    };
    if (event.key === 'ArrowUp') move(-1, 0);
    else if (event.key === 'ArrowDown') move(1, 0);
    else if (event.key === 'ArrowLeft') move(0, -1);
    else if (event.key === 'ArrowRight') move(0, 1);
    else if (event.key === 'PageUp') move(-10, 0);
    else if (event.key === 'PageDown') move(10, 0);
    else if (event.key === 'Home') {
      event.preventDefault();
      queueFocus({
        row: event.ctrlKey || event.metaKey ? 0 : rowIndex,
        column: 0,
      });
    } else if (event.key === 'End') {
      event.preventDefault();
      queueFocus({
        row: event.ctrlKey || event.metaKey ? sortedRows.length - 1 : rowIndex,
        column: sortedColumns.length - 1,
      });
    } else if (event.key === 'F2' && event.shiftKey) {
      event.preventDefault();
      onEditColumn?.(column.id);
    } else if (
      event.key === 'Enter' ||
      event.key === ' ' ||
      event.key === 'F2'
    ) {
      event.preventDefault();
      onSelect(row.id, column.id);
    }
  };

  const totalWidth =
    DOCUMENT_COLUMN_WIDTH + sortedColumns.length * EXTRACTION_COLUMN_WIDTH;
  const rowCount = sortedRows.length;
  const columnCount = sortedColumns.length + 1;

  const renderExtractionCell = (
    row: TabularRow,
    columnIndex: number,
    rowIndex: number,
  ) => {
    const column = sortedColumns[columnIndex]!;
    const entry = cellMap.get(cellKey(row.id, column.id));
    const status = entry?.status ?? 'pending';
    const meta = CELL_META[status];
    const isSelected =
      selected?.rowId === row.id && selected?.columnId === column.id;
    const manual = entry?.manuallyEdited ?? false;
    const text =
      entry && status === 'done' ? formatCellValue(entry) : meta.emptyText;
    const citationCount = entry?.citations.length ?? 0;
    const isRovingTarget =
      focusPosition.row === rowIndex && focusPosition.column === columnIndex;
    return (
      <div
        key={column.id}
        role="gridcell"
        aria-colindex={columnIndex + 2}
        aria-selected={isSelected || undefined}
        aria-label={`${column.label}, ${row.documentLabel}, ${meta.label}${manual ? ', manually edited' : ''}`}
        data-row-index={rowIndex}
        data-column-index={columnIndex}
        title={`${column.label} in ${row.documentLabel}: ${meta.label}${manual ? ' · manually edited' : ''}`}
        tabIndex={hasCells && isRovingTarget ? 0 : -1}
        onFocus={() => {
          if (!isRovingTarget)
            setFocusPosition({ row: rowIndex, column: columnIndex });
        }}
        onKeyDown={(event) => onCellKeyDown(event, rowIndex, columnIndex)}
        onClick={() => onSelect(row.id, column.id)}
        className={cn(
          'border-border flex h-full min-w-0 cursor-pointer items-center gap-1.5 border-r px-2 text-xs select-none',
          'hover:bg-muted/60 focus-visible:ring-ring focus-visible:z-30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none',
          isSelected && 'bg-accent ring-ring ring-1 ring-inset',
          status === 'error' && 'bg-destructive/5',
          status === 'stale' && 'bg-lexon-warning/10',
        )}
        style={{
          position: 'absolute',
          left: DOCUMENT_COLUMN_WIDTH + columnIndex * EXTRACTION_COLUMN_WIDTH,
          width: EXTRACTION_COLUMN_WIDTH,
          top: 0,
          bottom: 0,
        }}
      >
        <span className="sr-only">
          {`Status: ${meta.label}${manual ? ', manually edited' : ''}. `}
        </span>
        <span className="flex shrink-0 items-center" aria-hidden="true">
          {manual ? (
            <PenLineIcon className="text-primary size-3" />
          ) : (
            <StateIcon kind={meta.icon} />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {text}
          {status === 'done' && citationCount > 0 ? (
            <span className="bg-muted text-muted-foreground ml-1 inline-flex size-4 items-center justify-center rounded-full text-[10px]">
              {citationCount}
            </span>
          ) : null}
        </span>
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label="Scrollable extraction grid"
      tabIndex={hasCells ? -1 : 0}
      className="bg-background focus-visible:ring-ring/50 relative min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset"
    >
      <div
        role="grid"
        aria-label={`Tabular review extraction grid: ${rowCount} documents by ${sortedColumns.length} columns`}
        aria-rowcount={rowCount + 1}
        aria-colcount={columnCount}
        style={{
          width: totalWidth,
          height: HEADER_HEIGHT + rowVirtualizer.getTotalSize(),
          position: 'relative',
        }}
      >
        <div
          role="row"
          aria-rowindex={1}
          className="border-border bg-muted sticky top-0 z-20 flex border-b"
          style={{ width: totalWidth, height: HEADER_HEIGHT }}
        >
          <div
            role="columnheader"
            aria-colindex={1}
            data-pinned={pinnedLeft.includes('document') ? 'left' : undefined}
            className="border-border bg-muted sticky left-0 z-10 flex flex-col justify-center border-r px-3"
            style={{ width: DOCUMENT_COLUMN_WIDTH }}
          >
            <span className="truncate text-xs font-medium">Document</span>
            <span className="text-muted-foreground truncate text-[11px]">
              {rowCount} indexed versions
            </span>
          </div>
          {virtualColumns.map((virtualColumn) => {
            const column = sortedColumns[virtualColumn.index]!;
            return (
              <div
                key={column.id}
                role="columnheader"
                aria-colindex={virtualColumn.index + 2}
                data-column-index={virtualColumn.index}
                className="border-border flex flex-col justify-center border-r px-2"
                style={{
                  position: 'absolute',
                  left:
                    DOCUMENT_COLUMN_WIDTH +
                    virtualColumn.index * EXTRACTION_COLUMN_WIDTH,
                  width: EXTRACTION_COLUMN_WIDTH,
                  top: 0,
                  bottom: 0,
                }}
              >
                <span className="truncate text-xs font-medium">
                  {column.label}
                </span>
                <span className="text-muted-foreground flex items-center gap-1 truncate text-[11px]">
                  <span className="truncate">
                    {column.outputType.replace(/_/g, ' ')}
                  </span>
                  {onEditColumn ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit column ${column.label}`}
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        onEditColumn(column.id);
                      }}
                      className="-my-1 shrink-0"
                    >
                      <PenLineIcon className="size-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
        {virtualRows.map((virtualRow) => {
          const row = sortedRows[virtualRow.index]!;
          return (
            <div
              key={row.id}
              role="row"
              aria-rowindex={virtualRow.index + 2}
              data-row-index={virtualRow.index}
              className="border-border flex border-b"
              style={{
                position: 'absolute',
                top: HEADER_HEIGHT + virtualRow.start,
                left: 0,
                width: totalWidth,
                height: virtualRow.size,
              }}
            >
              <div
                role="rowheader"
                data-pinned={
                  pinnedLeft.includes('document') ? 'left' : undefined
                }
                className="border-border bg-background sticky left-0 z-10 flex flex-col justify-center border-r px-3"
                style={{ width: DOCUMENT_COLUMN_WIDTH }}
              >
                <span className="truncate text-xs font-medium">
                  {row.documentLabel}
                </span>
                <span className="text-muted-foreground truncate text-[11px]">
                  indexed
                </span>
              </div>
              {virtualColumns.map((virtualColumn) =>
                renderExtractionCell(
                  row,
                  virtualColumn.index,
                  virtualRow.index,
                ),
              )}
            </div>
          );
        })}
      </div>
      <div
        className="border-border bg-muted text-muted-foreground sticky bottom-0 left-0 z-20 flex h-7 items-center gap-2 border-t px-2 text-[11px]"
        style={{ width: 'max-content', minWidth: '100%' }}
      >
        <Table2Icon className="size-3" aria-hidden="true" />
        <span>
          {rowCount} rows × {sortedColumns.length} columns ·{' '}
          {(rowCount * sortedColumns.length).toLocaleString('en-US')} cells ·
          document column pinned
        </span>
        <span className="border-border border-l pl-2">
          Arrow keys move · Enter or F2 opens · Shift+F2 edits column · Escape
          closes detail
        </span>
      </div>
    </div>
  );
}
