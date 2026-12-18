'use client';

import {
  useMemo,
  useRef,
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
          className="size-3 text-amber-600 dark:text-amber-400"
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
          className="size-3 text-emerald-600 dark:text-emerald-400"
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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const step = 120;
    const vertical = 92;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      scroller.scrollBy({ left: step, behavior: 'instant' as ScrollBehavior });
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      scroller.scrollBy({ left: -step, behavior: 'instant' as ScrollBehavior });
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      scroller.scrollBy({
        top: vertical,
        behavior: 'instant' as ScrollBehavior,
      });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      scroller.scrollBy({
        top: -vertical,
        behavior: 'instant' as ScrollBehavior,
      });
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      scroller.scrollBy({
        top:
          (event.key === 'PageDown' ? 1 : -1) *
          Math.max(120, scroller.clientHeight * 0.85),
        behavior: 'instant' as ScrollBehavior,
      });
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      scroller.scrollTo({
        left: event.key === 'Home' ? 0 : scroller.scrollWidth,
        behavior: 'instant' as ScrollBehavior,
      });
    }
  };

  const totalWidth =
    DOCUMENT_COLUMN_WIDTH + sortedColumns.length * EXTRACTION_COLUMN_WIDTH;
  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualColumns = columnVirtualizer.getVirtualItems();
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
    return (
      <div
        key={column.id}
        role="gridcell"
        aria-colindex={columnIndex + 2}
        aria-selected={isSelected || undefined}
        data-row-index={rowIndex}
        data-column-index={columnIndex}
        title={`${column.label} in ${row.documentLabel}: ${meta.label}${manual ? ' · manually edited' : ''}`}
        tabIndex={-1}
        onClick={() => onSelect(row.id, column.id)}
        className={cn(
          'border-border flex h-full min-w-0 cursor-pointer items-center gap-1.5 border-r px-2 text-xs select-none',
          'hover:bg-muted/60',
          isSelected && 'bg-accent ring-ring ring-1 ring-inset',
          status === 'error' && 'bg-destructive/5',
          status === 'stale' && 'bg-amber-500/5',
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
            <PenLineIcon className="size-3 text-sky-600 dark:text-sky-400" />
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
      tabIndex={0}
      onKeyDown={onKeyDown}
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
                    <button
                      type="button"
                      aria-label={`Edit column ${column.label}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onEditColumn(column.id);
                      }}
                      className="hover:bg-muted focus-visible:ring-ring/50 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none focus-visible:ring-2"
                    >
                      <PenLineIcon className="size-2.5" aria-hidden="true" />
                    </button>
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
      </div>
    </div>
  );
}
