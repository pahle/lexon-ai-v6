'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleDashedIcon,
  RefreshCwIcon,
  XCircleIcon,
  Share2Icon,
  DownloadIcon,
  MessageSquareIcon,
  PlayIcon,
  CheckCircle2Icon,
  PlusIcon,
} from 'lucide-react';
import type {
  TabularCell,
  TabularReviewDetail,
  TabularReviewStreamEvent,
  TabularRunEstimate,
} from '@lexon/contracts';
import { TabularReviewStreamEventSchema } from '@lexon/contracts';
import type { TabularApi } from '@/lib/tabular-api';
import { identityApi } from '../organizations/page-state';
import { useWorkspace } from '../shell/workspace-provider';
import { TabularGrid } from './tabular-grid';
import { TabularCellDrawer } from './tabular-cell-drawer';
import { TabularShareDialog } from './tabular-share-dialog';
import { TabularColumnDialog } from './tabular-column-dialog';
import { TabularCostDialog } from './tabular-cost-dialog';
import { TabularRerunDialog } from './tabular-rerun-dialog';
import { TabularDocumentPicker } from './tabular-document-picker';
import { TabularChatPanel } from './tabular-chat-panel';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

type Selection = { rowId: string; columnId: string } | null;

function cellKey(rowId: string, columnId: string) {
  return `${rowId}:${columnId}`;
}

/** Merge a stream event into the cached detail, in place per cell. */
export function applyStreamEvent(
  detail: TabularReviewDetail,
  event: TabularReviewStreamEvent,
): TabularReviewDetail {
  if (event.reviewId !== detail.id) return detail;
  if (event.type === 'cell_status' || event.type === 'cell_error') {
    const key = cellKey(event.rowId, event.columnId);
    const cells = detail.cells.map((entry) => {
      if (cellKey(entry.rowId, entry.columnId) !== key) return entry;
      // Version fencing: a stale event must never overwrite a newer cell.
      if (entry.version > event.version) return entry;
      return {
        ...entry,
        status: event.type === 'cell_error' ? ('error' as const) : event.status,
        version: event.version,
      };
    });
    return { ...detail, cells };
  }
  return detail;
}

function useTabularStream(
  client: TabularApi,
  reviewId: string,
  onExportEvent?: (exportId: string, status: string) => void,
  onRunEvent?: (runId: string, status: string) => void,
) {
  const queryClient = useQueryClient();
  useEffect(() => {
    const source = new EventSource(client.eventsUrl(reviewId));
    const onMessage = (raw: MessageEvent) => {
      try {
        const parsed = TabularReviewStreamEventSchema.safeParse(
          JSON.parse(raw.data as string),
        );
        if (!parsed.success) return;
        if (parsed.data.type === 'export_status') {
          onExportEvent?.(parsed.data.exportId, parsed.data.status);
          return;
        }
        if (parsed.data.type === 'run_status') {
          onRunEvent?.(parsed.data.runId, parsed.data.status);
        }
        if (
          parsed.data.type === 'snapshot_invalidated' ||
          (parsed.data.type === 'run_status' &&
            [
              'completed',
              'completed_with_errors',
              'failed',
              'cancelled',
            ].includes(parsed.data.status))
        )
          void queryClient.invalidateQueries({
            queryKey: ['tabular-review', reviewId],
          });
        queryClient.setQueryData<TabularReviewDetail>(
          ['tabular-review', reviewId],
          (current) =>
            current ? applyStreamEvent(current, parsed.data) : current,
        );
      } catch {
        // A malformed event must never break the lane; the snapshot
        // invalidation path resyncs authoritative state.
      }
    };
    source.addEventListener('message', onMessage);
    return () => {
      source.removeEventListener('message', onMessage);
      source.close();
    };
  }, [client, reviewId, queryClient, onExportEvent, onRunEvent]);
}

function countByStatus(cells: TabularCell[]) {
  const counts = {
    done: 0,
    running: 0,
    error: 0,
    stale: 0,
    pending: 0,
    cancelled: 0,
    manual: 0,
  };
  for (const cell of cells) {
    counts[cell.status] += 1;
    if (cell.manuallyEdited) counts.manual += 1;
  }
  return counts;
}

const ROLE_LABEL = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
} as const;

export function TabularReviewPage({
  client,
  reviewId,
}: {
  client: TabularApi;
  reviewId: string;
}) {
  const [selected, setSelected] = useState<Selection>(null);
  const [costEstimate, setCostEstimate] = useState<TabularRunEstimate | null>(
    null,
  );
  const [estimateState, setEstimateState] = useState<
    'estimating' | 'ready' | 'starting'
  >('estimating');
  const [rerunOpen, setRerunOpen] = useState(false);
  const [rerunState, setRerunState] = useState<'ready' | 'starting'>('ready');
  const [actionError, setActionError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [exportState, setExportState] = useState<{
    id: string;
    status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
  } | null>(null);
  const queryClient = useQueryClient();
  const detailQuery = useQuery({
    queryKey: ['tabular-review', reviewId],
    queryFn: ({ signal }) => client.detail(reviewId, signal),
    retry: false,
  });
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [editingColumnId, setEditingColumnId] = useState<string | null>(null);
  const [addColumnOpen, setAddColumnOpen] = useState(false);
  const [addDocumentsOpen, setAddDocumentsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const handleRunEvent = useCallback((runId: string, status: string) => {
    if (status === 'queued' || status === 'running') {
      setActiveRunId(runId);
    } else {
      setActiveRunId((current) => (current === runId ? null : current));
    }
  }, []);
  const handleExportEvent = useCallback((exportId: string, status: string) => {
    setExportState((current) =>
      current && current.id === exportId
        ? { ...current, status: status as typeof current.status }
        : current,
    );
  }, []);
  useTabularStream(client, reviewId, handleExportEvent, handleRunEvent);

  const detail = detailQuery.data;
  const { identity } = useWorkspace();
  const organizationId = identity?.organization.id;
  const shareMembersQuery = useQuery({
    queryKey: ['tabular-share-members', organizationId],
    enabled: shareOpen && organizationId !== undefined,
    retry: false,
    queryFn: () => identityApi.listMembers(organizationId!, { limit: 100 }),
  });
  const shareMembers: { userId: string; displayName: string; email: string }[] =
    (shareMembersQuery.data?.items ?? [])
      .filter((member) => member.userId !== identity?.user.id)
      .map((member) => ({
        userId: member.userId,
        displayName: member.name,
        email: member.email,
      }));
  const counts = useMemo(
    () => (detail ? countByStatus(detail.cells) : null),
    [detail],
  );

  const selectedCell = useMemo(() => {
    if (!detail || !selected) return null;
    return (
      detail.cells.find(
        (entry) =>
          entry.rowId === selected.rowId &&
          entry.columnId === selected.columnId,
      ) ?? null
    );
  }, [detail, selected]);
  const selectedRow = useMemo(
    () => detail?.rows.find((row) => row.id === selected?.rowId) ?? null,
    [detail, selected],
  );
  const selectedColumn = useMemo(
    () =>
      detail?.columns.find((column) => column.id === selected?.columnId) ??
      null,
    [detail, selected],
  );

  const openCostEstimate = async () => {
    setActionError(null);
    setEstimateState('estimating');
    setCostEstimate(null);
    try {
      const estimate = await client.estimateRun(reviewId, {
        overwriteManualEdits: false,
      });
      setCostEstimate(estimate);
      setEstimateState('ready');
    } catch {
      setActionError('The cost estimate could not be prepared.');
    }
  };
  const startRun = async (estimateVersion: number) => {
    setEstimateState('starting');
    try {
      const started = await client.startRun(reviewId, {
        estimateVersion,
        overwriteManualEdits: false,
      });
      setActiveRunId(started.id);
      setCostEstimate(null);
      await detailQuery.refetch();
    } catch {
      setEstimateState('ready');
      setActionError('The run could not be started.');
    }
  };
  const rerun = async ({
    overwriteManualEdits,
  }: {
    overwriteManualEdits: boolean;
  }) => {
    setRerunState('starting');
    try {
      const estimate = await client.estimateRun(reviewId, {
        overwriteManualEdits,
      });
      await client.startRun(reviewId, {
        estimateVersion: estimate.version,
        overwriteManualEdits,
      });
      setRerunOpen(false);
      setRerunState('ready');
      await detailQuery.refetch();
    } catch {
      setRerunState('ready');
      setActionError('The re-run could not be started.');
    }
  };

  if (detailQuery.isPending) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="flex h-full items-center justify-center"
      >
        <Spinner className="size-6" />
        <span className="sr-only">Loading review…</span>
      </div>
    );
  }
  if (detailQuery.isError || !detail) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2">
        <p className="text-muted-foreground text-sm">
          The review could not be loaded.
        </p>
        <Button variant="outline" onClick={() => void detailQuery.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const total = detail.cells.length;
  const complete = counts!.done;
  const percent = total === 0 ? 0 : Math.round((complete / total) * 100);
  const running = detail.status === 'running';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-border flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 md:px-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="font-serif text-[24px] leading-[normal] font-normal tracking-[-0.005em]">
            {detail.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {detail.matterId ? 'Matter review' : 'Standalone'}
            </Badge>
            <Badge variant="secondary">{detail.rowCount} documents</Badge>
            <Badge variant="secondary">{detail.columnCount} columns</Badge>
            <span className="text-muted-foreground text-xs">
              Your role: {ROLE_LABEL[detail.role]}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShareOpen(true)}
          >
            <Share2Icon aria-hidden="true" />
            Share
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void client
                .requestExport(reviewId, { includeInactiveColumns: false })
                .then((created) =>
                  setExportState({ id: created.id, status: created.status }),
                )
                .catch((cause: unknown) =>
                  setActionError(
                    cause instanceof Error
                      ? cause.message
                      : 'The export could not be started.',
                  ),
                );
            }}
          >
            <DownloadIcon aria-hidden="true" />
            Export XLSX
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={chatOpen}
            onClick={() => setChatOpen((current) => !current)}
          >
            <MessageSquareIcon aria-hidden="true" />
            Chat
          </Button>
          {running && detail.canRun ? (
            <Button
              variant="outline"
              size="sm"
              disabled={activeRunId === null}
              onClick={() => {
                if (activeRunId === null) return;
                void client
                  .cancelRun(reviewId, activeRunId)
                  .catch((cause: unknown) =>
                    setActionError(
                      cause instanceof Error
                        ? cause.message
                        : 'The run could not be cancelled.',
                    ),
                  );
              }}
            >
              <XCircleIcon aria-hidden="true" />
              Cancel run
            </Button>
          ) : null}
          {detail.canRun && counts!.stale + counts!.error > 0 && !running ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRerunOpen(true)}
            >
              <RefreshCwIcon aria-hidden="true" />
              Re-run stale/failed
            </Button>
          ) : null}
          {detail.canEdit ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAddDocumentsOpen(true)}
            >
              <PlusIcon aria-hidden="true" />
              Add documents
            </Button>
          ) : null}
          {detail.canEdit ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAddColumnOpen(true)}
            >
              <PlusIcon aria-hidden="true" />
              Add column
            </Button>
          ) : null}
          {detail.canRun && !running ? (
            <Button size="sm" onClick={() => void openCostEstimate()}>
              <PlayIcon aria-hidden="true" />
              Run review
            </Button>
          ) : null}
        </div>
      </div>
      <div
        role="status"
        className="border-border flex items-center gap-3 border-b px-4 py-2 md:px-6"
      >
        {running ? (
          <Spinner className="size-3.5" aria-hidden="true" />
        ) : detail.status === 'complete' ? (
          <CheckCircle2Icon
            className="size-3.5 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
        ) : detail.status === 'rerun_needed' ? (
          <RefreshCwIcon
            className="size-3.5 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
        ) : (
          <CircleDashedIcon
            className="text-muted-foreground size-3.5"
            aria-hidden="true"
          />
        )}
        <span className="min-w-0 flex-1 truncate text-sm">
          {running ? (
            <>
              <b>Run in progress.</b> {complete} of {total} cells complete
              {counts!.error > 0
                ? ` · ${counts!.error} errors isolated to their cells`
                : ''}
              {counts!.stale > 0 ? ` · ${counts!.stale} stale` : ''}
              {counts!.manual > 0
                ? ` · ${counts!.manual} manual edits protected`
                : ''}
            </>
          ) : detail.status === 'rerun_needed' ? (
            <>
              <b>Re-run needed.</b> {counts!.stale + counts!.error} cells are
              stale or failed. Done cells are not repeated
              {counts!.manual > 0
                ? `; ${counts!.manual} manual edits stay protected unless you choose otherwise`
                : ''}
              .
            </>
          ) : detail.status === 'complete' ? (
            <>
              <b>Run complete.</b> {complete} of {total} cells done
              {counts!.error > 0 ? ` · ${counts!.error} errors` : ''}
              {counts!.manual > 0 ? ` · ${counts!.manual} manual edits` : ''}.
            </>
          ) : (
            <>
              <b>Ready to run.</b> {total} cells are pending.
            </>
          )}
        </span>
        <span className="bg-muted relative h-1.5 w-32 overflow-hidden rounded-full">
          <span
            className="bg-primary absolute inset-y-0 left-0 rounded-full transition-[width]"
            style={{ width: `${percent}%` }}
          />
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {percent}%
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <TabularGrid
          rows={detail.rows}
          columns={detail.columns}
          cells={detail.cells}
          selected={selected}
          onSelect={(rowId, columnId) => setSelected({ rowId, columnId })}
          onEditColumn={(columnId) => setEditingColumnId(columnId)}
        />
        {selected && selectedCell && selectedRow && selectedColumn ? (
          <TabularCellDrawer
            cell={selectedCell}
            row={selectedRow}
            column={selectedColumn}
            onClose={() => setSelected(null)}
            onSaveEdit={async (value, manualNote) => {
              try {
                const updated = await client.editCell(
                  reviewId,
                  selectedCell.rowId,
                  selectedCell.columnId,
                  {
                    value: { type: 'text', text: value },
                    expectedVersion: selectedCell.version,
                    note: manualNote,
                  },
                );
                queryClient.setQueryData<TabularReviewDetail>(
                  ['tabular-review', reviewId],
                  (current) =>
                    current
                      ? {
                          ...current,
                          cells: current.cells.map((entry) =>
                            entry.rowId === updated.rowId &&
                            entry.columnId === updated.columnId
                              ? updated
                              : entry,
                          ),
                        }
                      : current,
                );
              } catch (error) {
                setActionError(
                  error instanceof Error
                    ? error.message
                    : 'The manual edit could not be saved.',
                );
                throw error;
              }
            }}
            onRetry={async () => {
              try {
                await client.retryCells(reviewId, {
                  rowIds: [selectedCell.rowId],
                  columnIds: [selectedCell.columnId],
                });
              } catch (error) {
                setActionError(
                  error instanceof Error
                    ? error.message
                    : 'The cell could not be retried.',
                );
                throw error;
              }
            }}
          />
        ) : null}
        {chatOpen ? (
          <TabularChatPanel
            client={client}
            reviewId={reviewId}
            onClose={() => setChatOpen(false)}
          />
        ) : null}
      </div>
      {exportState ? (
        <div
          role="status"
          className="border-border bg-background fixed bottom-4 left-1/2 z-40 flex w-[min(520px,calc(100%-32px))] -translate-x-1/2 items-center gap-3 rounded-lg border px-4 py-3 shadow-lg"
        >
          <span className="min-w-0 flex-1 text-sm">
            {exportState.status === 'ready' ? (
              <>
                <b>XLSX export ready</b>
                <span className="text-muted-foreground block text-xs">
                  vendor-agreement-risk-matrix.xlsx · Export download is
                  audited.
                </span>
              </>
            ) : exportState.status === 'failed' ? (
              <>
                <b>Export failed</b>
                <span className="text-muted-foreground block text-xs">
                  The workbook could not be generated. You can retry the export.
                </span>
              </>
            ) : (
              <>
                <b>Export queued</b>
                <span className="text-muted-foreground block text-xs">
                  The workbook is being generated in the background.
                </span>
              </>
            )}
          </span>
          {exportState.status === 'ready' ? (
            <a
              href={client.exportDownloadUrl(reviewId, exportState.id)}
              className="border-input bg-background hover:bg-muted inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm"
            >
              <DownloadIcon className="size-3.5" aria-hidden="true" />
              Download
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => setExportState(null)}
            className="hover:bg-muted shrink-0 cursor-pointer rounded-md px-2 py-1 text-sm"
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {editingColumnId !== null && detail
        ? (() => {
            const column = detail.columns.find(
              (entry) => entry.id === editingColumnId,
            );
            if (!column) return null;
            return (
              <TabularColumnDialog
                column={column}
                staleCount={counts?.stale ?? 0}
                onClose={() => setEditingColumnId(null)}
                onSave={async (input) => {
                  const updated = await client.updateColumn(
                    reviewId,
                    editingColumnId,
                    { ...input, expectedVersion: column.version },
                  );
                  void updated;
                  await detailQuery.refetch();
                  setEditingColumnId(null);
                }}
              />
            );
          })()
        : null}
      {addColumnOpen && detail ? (
        <TabularColumnDialog
          column={{
            id: '',
            reviewId,
            label: '',
            question: '',
            outputType: 'text',
            options: null,
            modelOverride: null,
            position: detail.columns.length,
            version: 1,
          }}
          staleCount={0}
          mode="add"
          onClose={() => setAddColumnOpen(false)}
          onSave={async (input) => {
            const created = await client.createColumn(reviewId, {
              label: input.label,
              question: input.question,
              outputType: (input.outputType ?? 'text') as never,
              position: detail.columns.length,
            });
            void created;
            await detailQuery.refetch();
            setAddColumnOpen(false);
          }}
        />
      ) : null}
      {addDocumentsOpen && detail ? (
        <TabularDocumentPicker
          loadOptions={() => client.documentOptions()}
          onClose={() => setAddDocumentsOpen(false)}
          onAdd={async (option) => {
            const created = await client.addRow(reviewId, {
              documentVersionId: option.documentVersionId,
              position: detail.rows.length,
            });
            void created;
            await detailQuery.refetch();
            setAddDocumentsOpen(false);
          }}
        />
      ) : null}
      {shareOpen ? (
        <TabularShareDialog
          client={client}
          reviewId={reviewId}
          reviewName={detail?.name ?? ''}
          members={shareMembers}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      {actionError ? (
        <p role="alert" className="text-destructive px-4 py-1 text-xs">
          {actionError}
        </p>
      ) : null}
      {costEstimate || estimateState === 'estimating' ? (
        costEstimate ? (
          <TabularCostDialog
            estimate={costEstimate}
            state={estimateState}
            onCancel={() => {
              setCostEstimate(null);
              setEstimateState('estimating');
            }}
            onRun={(version) => void startRun(version)}
          />
        ) : null
      ) : null}
      {rerunOpen ? (
        <TabularRerunDialog
          staleCount={counts!.stale}
          errorCount={counts!.error}
          manualCount={counts!.manual}
          state={rerunState}
          onCancel={() => setRerunOpen(false)}
          onRerun={(input) => void rerun(input)}
        />
      ) : null}
    </div>
  );
}
