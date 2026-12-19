'use client';

import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEventHandler,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  RowCheckbox,
  SelectAllCheckbox,
  type RowSelectionState,
} from './row-selection';

export type DataColumn<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  width?: string;
  /** Minimum width the column keeps even when the table is tight (r31 'Re-run needed' must never clip). */
  minWidth?: string;
  numeric?: boolean;
  muted?: boolean;
  /** Wrap instead of truncating (r18 `.dv-table td.wrap`); the row grows. */
  wrap?: boolean;
  /** Header text is read by screen readers only (the row-menu column). */
  hideHeader?: boolean;
};

export type RowDndProps = {
  draggable?: boolean;
  onDragStart?: DragEventHandler<HTMLElement>;
  onDragEnd?: DragEventHandler<HTMLElement>;
  onDragOver?: DragEventHandler<HTMLElement>;
  onDragLeave?: DragEventHandler<HTMLElement>;
  onDrop?: DragEventHandler<HTMLElement>;
};

export type MobileRow = {
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
};

const MOBILE_BELOW = 768;

/** Width of the element, from its own box (not the viewport), so it works inside any layout. */
function useContainerWidth(ref: { current: HTMLElement | null }) {
  const [width, setWidth] = useState<number | null>(null);
  // Measure synchronously with the mount commit, before the first paint.
  // Waiting for the observer's first notification means the first frames
  // render the desktop row structure and the measurement then flips them to
  // the mobile one — remounting every row. An inline editor open in a row
  // loses its draft and focus to that flip: the depth-refused capture flake
  // typed its first character into the desktop input the observer flip then
  // destroyed, and the rest landed in the remounted mobile one ("xhibits").
  // A zero width means the box is not laid out (or jsdom, which reports no
  // geometry); the observer remains the only measurement source then.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measured = el.getBoundingClientRect().width;
    if (measured > 0) setWidth(measured);
  }, [ref]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) =>
      setWidth(entries[0]!.contentRect.width),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function useMobileViewport() {
  const query = '(max-width: 767.98px)';
  const supported =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  const [mobile, setMobile] = useState<boolean | null>(() =>
    supported ? window.matchMedia(query).matches : null,
  );
  useEffect(() => {
    if (!supported) return;
    const media = window.matchMedia(query);
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [supported]);
  return mobile;
}

const interactive =
  'button, a, input, [role="checkbox"], [role="menuitem"], [role="menu"]';

export function DataTable<T>({
  columns,
  rows,
  getRowId,
  onOpen,
  sort,
  selection,
  mobileRow,
  rowLabel = () => 'Select row',
  openLabel = () => 'Open row',
  rowAttributes,
  rowClassName,
  rowDnd,
  isOpenable,
}: {
  columns: DataColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  onOpen?: (row: T) => void;
  sort?: { key: string; direction: 'ascending' | 'descending' };
  selection?: RowSelectionState;
  /** Mobile list item; defaults to the first column as title and the rest as meta. */
  mobileRow?: (row: T) => MobileRow;
  rowLabel?: (row: T) => string;
  openLabel?: (row: T) => string;
  /** Per-row attributes such as data markers or a tinted row class. */
  rowAttributes?: (row: T) => Record<string, string | undefined>;
  /** Per-row tint or state class, merged with the kit row classes. */
  rowClassName?: (row: T) => string | undefined;
  /** Rows without an open action do not receive row keyboard focus or pointer affordance. */
  isOpenable?: (row: T) => boolean;
  /** Native HTML5 drag-and-drop handlers for draggable rows and drop-target rows. */
  rowDnd?: (row: T) => RowDndProps | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(ref);
  const viewportMobile = useMobileViewport();
  const mobile = viewportMobile ?? (width !== null && width < MOBILE_BELOW);
  const openable = (row: T) => onOpen && (isOpenable?.(row) ?? true);
  const open = (row: T) => (event: MouseEvent) => {
    if (openable(row) && !(event.target as HTMLElement).closest(interactive))
      onOpen!(row);
  };
  // Rows keep their pointer affordance, but keyboard/assistive technology
  // never has to treat a plain tr/li as a control: the activatable row owns
  // a real Open button. This is the supported row-action pattern for the
  // data-view foundation.
  const openControl = (row: T) =>
    openable(row) ? (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={openLabel(row)}
        onClick={(event) => {
          event.stopPropagation();
          onOpen!(row);
        }}
      >
        <ChevronRightIcon aria-hidden="true" />
      </Button>
    ) : null;
  const hasOpenColumn = onOpen !== undefined;
  const pageIds = rows.map(getRowId);

  const mobilePresentation = (m: MobileRow) => {
    const titleOnly = !m.lead && !m.sub && !m.badge && !m.meta && !m.trailing;
    // State-preserving escape hatch: when the mobile row is only the first
    // cell (the inline folder editor pattern), render it in exactly the same
    // child position inside the same td across the breakpoint. React then
    // keeps the editor component instance, draft, and focus instead of
    // remounting the row tree.
    if (titleOnly) return m.title;
    return (
      <span className="flex min-w-0 flex-1 items-start gap-3">
        {m.lead}
        <span className="flex min-w-0 flex-1 flex-col gap-[3px] text-[13px] leading-[1.3]">
          <b className="truncate text-sm leading-[1.3] font-medium">
            {m.title}
          </b>
          {m.sub ? (
            <small className="text-muted-foreground truncate text-xs leading-[1.3]">
              {m.sub}
            </small>
          ) : null}
          {m.badge ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {m.badge}
            </span>
          ) : null}
          {m.meta ? (
            <span className="text-muted-foreground flex flex-wrap items-center gap-1.5">
              {m.meta}
            </span>
          ) : null}
        </span>
        {m.trailing}
      </span>
    );
  };

  return (
    <div ref={ref} data-slot="data-table">
      {/*
        One DOM tree in both presentations. The elements remain table/tr/td
        hosts, so crossing 768px changes layout and ARIA roles without a
        React remount; stateful cell content can survive the transition.
      */}
      <Table
        role={mobile ? 'list' : 'table'}
        className={cn(
          'w-full text-sm',
          mobile ? 'block' : 'table-fixed border-collapse',
        )}
      >
        <TableHeader
          className={mobile ? 'hidden' : undefined}
          role={mobile ? 'presentation' : 'rowgroup'}
        >
          <TableRow className="hover:bg-transparent" role="row">
            {selection ? (
              <TableHead
                scope="col"
                className="bg-muted border-border w-[52px] border-y pr-0 pl-5"
              >
                <span className="sr-only">Selection</span>
                <SelectAllCheckbox pageIds={pageIds} selection={selection} />
              </TableHead>
            ) : null}
            {columns.map((column, index) => {
              const sorted =
                sort?.key === column.key ? sort.direction : undefined;
              return (
                <TableHead
                  key={column.key}
                  scope="col"
                  aria-sort={sorted}
                  style={
                    column.width || column.minWidth
                      ? { width: column.width, minWidth: column.minWidth }
                      : undefined
                  }
                  className={cn(
                    'bg-muted text-muted-foreground border-border h-10 border-y px-3 text-[13px]',
                    !selection && index === 0 && 'pl-5',
                    !hasOpenColumn && index === columns.length - 1 && 'pr-4',
                    column.numeric && 'text-right',
                  )}
                >
                  {column.hideHeader ? (
                    <span className="sr-only">{column.header}</span>
                  ) : sorted ? (
                    <span className="text-foreground inline-flex items-center gap-1">
                      {column.header}
                      {sorted === 'descending' ? (
                        <ArrowDownIcon
                          className="text-muted-foreground size-3.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <ArrowUpIcon
                          className="text-muted-foreground size-3.5"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  ) : (
                    column.header
                  )}
                </TableHead>
              );
            })}
            {hasOpenColumn ? (
              <TableHead
                scope="col"
                className="bg-muted border-border w-[44px] border-y pr-2 pl-1"
              >
                <span className="sr-only">Open</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody
          className={mobile ? 'border-border block border-t' : undefined}
          role={mobile ? 'presentation' : 'rowgroup'}
        >
          {rows.map((row) => {
            const id = getRowId(row);
            const m: MobileRow = mobileRow
              ? mobileRow(row)
              : {
                  title: columns[0]!.cell(row),
                  meta: columns
                    .slice(1)
                    .map((c) => <span key={c.key}>{c.cell(row)}</span>),
                };
            const dnd = rowDnd?.(row);
            return (
              <TableRow
                key={id}
                role={mobile ? 'listitem' : 'row'}
                data-slot={mobile ? 'data-mobile-row' : 'table-row'}
                data-state={
                  selection?.selectedIds.has(id) ? 'selected' : undefined
                }
                onClick={open(row)}
                className={cn(
                  'focus-visible:ring-ring/50 outline-none focus-visible:ring-3 focus-visible:ring-inset data-[state=selected]:bg-muted/70',
                  mobile
                    ? 'border-border flex items-start gap-3 border-b py-3 pr-2 pl-4 last:border-b-0'
                    : undefined,
                  openable(row) && 'cursor-pointer',
                  rowClassName?.(row),
                )}
                {...rowAttributes?.(row)}
                {...dnd}
              >
                {selection ? (
                  <TableCell
                    role={mobile ? 'presentation' : 'cell'}
                    className={cn(
                      'w-[52px] pr-0 pl-5',
                      mobile && 'block w-auto flex-none p-0 pt-2',
                    )}
                  >
                    <RowCheckbox
                      id={id}
                      label={rowLabel(row)}
                      selection={selection}
                    />
                  </TableCell>
                ) : null}
                {columns.map((column, index) => (
                  <TableCell
                    key={column.key}
                    role={mobile ? 'presentation' : 'cell'}
                    className={cn(
                      'h-12 px-3 py-1.5',
                      // r18 `.w-menu`: the row-menu column never truncates —
                      // an ellipsis glyph would bleed at the card edge.
                      column.hideHeader
                        ? 'text-right overflow-visible text-clip'
                        : column.wrap
                          ? 'whitespace-normal'
                          : 'truncate',
                      !selection && index === 0 && 'pl-5',
                      !hasOpenColumn && index === columns.length - 1 && 'pr-4',
                      column.numeric && 'text-right tabular-nums',
                      column.muted && 'text-muted-foreground',
                      mobile && 'block h-auto border-0 p-0 whitespace-normal',
                      mobile && index === 0 && 'min-w-0 flex-1 pl-0',
                      mobile && index !== 0 && 'hidden',
                    )}
                  >
                    {mobile && index === 0
                      ? mobilePresentation(m)
                      : column.cell(row)}
                  </TableCell>
                ))}
                {hasOpenColumn ? (
                  <TableCell
                    role={mobile ? 'presentation' : 'cell'}
                    className={cn(
                      'h-12 pr-2 pl-1 text-right',
                      mobile && 'block h-auto flex-none p-0 pt-1',
                    )}
                  >
                    {openControl(row)}
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
