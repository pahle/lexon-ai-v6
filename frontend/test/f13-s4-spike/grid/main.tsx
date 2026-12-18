import React, { useCallback, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { tableFeatures, useTable } from '@tanstack/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import './styles.css';

type RowData = { id: string } & Record<`c${number}`, string>;
type CellState =
  'empty' | 'queued' | 'running' | 'done' | 'failed' | 'manual' | 'stale';

const rows = Array.from({ length: 50 }, (_, row) => {
  const item = { id: `r${row}` } as RowData;
  for (let column = 0; column < 20; column += 1)
    item[`c${column}` as `c${number}`] = `v${row}-${column}`;
  return item;
});
const columnKeys = Array.from(
  { length: 20 },
  (_, column) => `c${column}` as const,
);
const features = tableFeatures({});
const columns: Array<ColumnDef<typeof features, RowData>> = columnKeys.map(
  (key) => ({
    accessorKey: key,
    header: key.toUpperCase(),
    cell: (info) => info.getValue<string>(),
  }),
);
const states: CellState[] = [
  'queued',
  'running',
  'done',
  'done',
  'done',
  'failed',
  'manual',
  'stale',
];
const stateGlyphs: Record<CellState, string> = {
  empty: '○',
  queued: '◷',
  running: '…',
  done: '✓',
  failed: '!',
  manual: '✎',
  stale: '↻',
};

declare global {
  interface Window {
    __f13SpikeReady?: boolean;
    __f13Measure?: (durationMs: number) => Promise<Record<string, unknown>>;
    __f13LongTasks?: { count: number; total: number; max: number };
  }
}

function syntheticIndex(index: number) {
  let value = (index + 1) * 1103515245 + 12345;
  return () => {
    value = (value * 1103515245 + 12345) >>> 0;
    return value;
  };
}

function Grid() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [cellStates, setCellStates] = useState<Record<string, CellState>>({});
  const random = useMemo(() => syntheticIndex(42), []);
  const table = useTable({ features, columns, data: rows });
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 46,
    overscan: 3,
    useFlushSync: false,
  });
  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    count: columnKeys.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 180,
    overscan: 1,
    useFlushSync: false,
  });
  const visibleColumns = columnVirtualizer.getVirtualItems();
  const visibleRows = rowVirtualizer.getVirtualItems();
  const tableRows = table.getRowModel().rows;

  const startStreaming = useCallback(
    (durationMs: number) => {
      const started = performance.now();
      const timer = window.setInterval(() => {
        if (performance.now() - started >= durationMs) {
          window.clearInterval(timer);
          return;
        }
        setCellStates((current) => {
          const next = { ...current };
          for (let n = 0; n < 20; n += 1) {
            const row = random() % 50;
            const column = random() % 20;
            next[`${row}:${column}`] = states[random() % states.length]!;
          }
          return next;
        });
      }, 40);
      return timer;
    },
    [random],
  );

  return (
    <main>
      <h1>F13 S4 grid spike</h1>
      <div className="toolbar">
        50 rows × 20 generated columns; values are placeholders.
      </div>
      <div ref={scrollRef} data-testid="grid-scroll" className="scroll">
        <div
          className="canvas"
          style={{
            width: columnVirtualizer.getTotalSize() + 160,
            height: rowVirtualizer.getTotalSize() + 42,
          }}
        >
          <div
            className="header-row"
            style={{ width: columnVirtualizer.getTotalSize() + 160 }}
          >
            <div className="document-header">Document</div>
            {visibleColumns.map((virtualColumn) => (
              <div
                key={virtualColumn.key}
                data-header-cell
                className="header-cell"
                style={{
                  transform: `translateX(${virtualColumn.start + 160}px)`,
                  width: virtualColumn.size,
                }}
              >
                {columnKeys[virtualColumn.index]!.toUpperCase()}
              </div>
            ))}
          </div>
          {visibleRows.map((virtualRow) => {
            const row = tableRows[virtualRow.index]!;
            return (
              <div
                key={virtualRow.key}
                data-row
                className="row"
                style={{
                  transform: `translateY(${virtualRow.start + 42}px)`,
                  height: virtualRow.size,
                }}
              >
                <div className="document-cell">{row.original.id}</div>
                {visibleColumns.map((virtualColumn) => {
                  const key = `${virtualRow.index}:${virtualColumn.index}`;
                  const state = cellStates[key] ?? 'empty';
                  return (
                    <div
                      key={virtualColumn.key}
                      data-cell
                      data-state={state}
                      className="cell"
                      style={{
                        transform: `translateX(${virtualColumn.start + 160}px)`,
                        width: virtualColumn.size,
                      }}
                    >
                      <span aria-hidden>{stateGlyphs[state]}</span>
                      <span className="sr-only">{state}</span>
                      <span>
                        {row.original[columnKeys[virtualColumn.index]!]}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <Exposure scrollRef={scrollRef} startStreaming={startStreaming} />
    </main>
  );
}

function Exposure({
  scrollRef,
  startStreaming,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  startStreaming: (durationMs: number) => number;
}) {
  React.useEffect(() => {
    window.__f13LongTasks = { count: 0, total: 0, max: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__f13LongTasks!.count += 1;
          window.__f13LongTasks!.total += entry.duration;
          window.__f13LongTasks!.max = Math.max(
            window.__f13LongTasks!.max,
            entry.duration,
          );
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch (error) {
      void error;
    }
    window.__f13Measure = async (durationMs: number) => {
      const element = scrollRef.current;
      if (!element) throw new Error('missing scroll element');
      const deltas: number[] = [];
      const started = performance.now();
      const timer = startStreaming(durationMs);
      await new Promise<void>((resolve) => {
        let last = performance.now();
        const step = (now: number) => {
          deltas.push(now - last);
          last = now;
          const progress = Math.min(1, (now - started) / durationMs);
          const phase = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
          element.scrollTop =
            phase * Math.max(0, element.scrollHeight - element.clientHeight);
          element.scrollLeft =
            phase * Math.max(0, element.scrollWidth - element.clientWidth);
          if (now - started < durationMs) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      window.clearInterval(timer);
      const sorted = [...deltas].sort((a, b) => a - b);
      const quantile = (q: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
      return {
        durationMs,
        frames: deltas.length,
        meanFrameMs:
          deltas.reduce((sum, value) => sum + value, 0) /
          Math.max(1, deltas.length),
        p50FrameMs: quantile(0.5),
        p95FrameMs: quantile(0.95),
        p99FrameMs: quantile(0.99),
        maxFrameMs: sorted.at(-1) ?? 0,
        longTasks: window.__f13LongTasks,
        renderedRows: document.querySelectorAll('[data-row]').length,
        renderedCells: document.querySelectorAll('[data-cell]').length,
        totalCells: 50 * 20,
        scrollWidth: element.scrollWidth,
        scrollHeight: element.scrollHeight,
      };
    };
    window.__f13SpikeReady = true;
  }, [scrollRef, startStreaming]);
  return null;
}

createRoot(document.getElementById('root')!).render(<Grid />);
