'use client';

import Link from 'next/link';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  FileTextIcon,
  PenLineIcon,
  RotateCwIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TabularCell, TabularColumn, TabularRow } from '@lexon/contracts';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';

const STATUS_LABEL = {
  done: 'Done',
  running: 'Running',
  error: 'Extraction failed',
  stale: 'Stale',
  pending: 'Pending',
  cancelled: 'Cancelled',
} as const;

function formatValue(cell: TabularCell): string {
  if (!cell.value) return '—';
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
      return '—';
  }
}

function citationSourceHref(
  row: TabularRow,
  citation: TabularCell['citations'][number] | undefined,
): string | null {
  if (!citation) return null;
  const suffix = citation.page === null ? '' : `?page=${citation.page}`;
  if (row.documentProjectId !== null)
    return `/matters/${row.documentProjectId}/documents/${row.documentId}${suffix}`;
  if (row.libraryScope !== null && row.libraryKind !== null)
    return `/library/${row.libraryScope}/${row.libraryKind}/documents/${row.documentId}${suffix}`;
  return null;
}

export function TabularCellDrawer({
  cell,
  row,
  column,
  onClose,
  onSaveEdit,
  onRetry,
}: {
  cell: TabularCell;
  row: TabularRow;
  column: TabularColumn;
  onClose: () => void;
  onSaveEdit?: (value: string, manualNote: string) => Promise<void>;
  onRetry?: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draftValue, setDraftValue] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    setEditing(false);
    setSaving(false);
    setRetrying(false);
  }, [cell.rowId, cell.columnId]);
  const verified = cell.citations.filter(
    (citation) => citation.verificationState === 'verified',
  ).length;
  return (
    <aside
      aria-label="Cell detail"
      className="border-border flex w-[380px] shrink-0 flex-col border-l"
    >
      <div className="border-border flex items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-medium">{column.label}</h2>
          <p className="text-muted-foreground truncate text-xs">
            {row.documentLabel} · {column.outputType.replace(/_/g, ' ')} column
            {cell.citations.length > 0
              ? ` · ${verified === cell.citations.length ? 'verified citations' : 'citations need review'}`
              : ''}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close cell detail"
          onClick={onClose}
          className="hover:bg-muted focus-visible:ring-ring/50 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{STATUS_LABEL[cell.status]}</Badge>
          {cell.citations.length > 0 ? (
            <Badge variant="secondary">
              {verified} of {cell.citations.length} verified citations
            </Badge>
          ) : null}
          {cell.manuallyEdited ? (
            <Badge variant="secondary">
              <PenLineIcon className="size-3" aria-hidden="true" />
              Manually edited
            </Badge>
          ) : null}
        </div>
        {editing ? (
          <form
            className="border-border bg-muted/40 flex flex-col gap-2 rounded-md border px-3 py-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!onSaveEdit) return;
              setSaving(true);
              void onSaveEdit(draftValue, draftNote).finally(() =>
                setSaving(false),
              );
            }}
          >
            <label
              className="text-muted-foreground text-xs"
              htmlFor="cell-edit-value"
            >
              Cell value
            </label>
            <textarea
              id="cell-edit-value"
              rows={2}
              value={draftValue}
              onChange={(event) => setDraftValue(event.target.value)}
              className="border-input bg-background focus-visible:ring-ring/50 w-full rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
            />
            <label
              className="text-muted-foreground text-xs"
              htmlFor="cell-edit-note"
            >
              Reviewer note
            </label>
            <input
              id="cell-edit-note"
              aria-label="Reviewer note"
              value={draftNote}
              onChange={(event) => setDraftNote(event.target.value)}
              placeholder="Why is this correction accurate?"
              className="border-input bg-background focus-visible:ring-ring/50 w-full rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? 'Saving…' : 'Save edit'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="border-border bg-muted/40 rounded-md border px-3 py-2.5">
            <span className="text-muted-foreground text-xs">Cell value</span>
            <p className="mt-0.5 text-sm font-medium break-words">
              {formatValue(cell)}
            </p>
          </div>
        )}
        {cell.manualNote ? (
          <div className="border-border rounded-md border px-3 py-2.5 text-sm">
            <b>Reviewer note.</b> {cell.manualNote}
          </div>
        ) : null}
        <div>
          <h3 className="mb-1.5 text-[13px] font-medium">Citations</h3>
          {cell.citations.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              No citations recorded for this cell.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {cell.citations.map((citation, index) => (
                <div
                  key={citation.id}
                  className="border-border rounded-md border px-3 py-2.5"
                >
                  <div className="flex items-center gap-2 text-xs">
                    <span className="bg-primary text-primary-foreground inline-flex size-4 items-center justify-center rounded-full text-[10px]">
                      {index + 1}
                    </span>
                    <span className="text-muted-foreground min-w-0 flex-1 truncate">
                      {row.documentLabel}
                      {citation.page !== null ? ` · page ${citation.page}` : ''}
                      {citation.paragraph !== null
                        ? `, paragraph ${citation.paragraph}`
                        : ''}
                    </span>
                  </div>
                  <blockquote className="border-border text-muted-foreground mt-2 border-l-2 pl-2 text-xs italic">
                    {citation.excerpt}
                  </blockquote>
                  <div className="mt-2 flex items-center gap-1.5 text-xs">
                    {citation.verificationState === 'verified' ? (
                      <>
                        <CheckCircle2Icon
                          className="size-3 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>Verified citation · exact anchor</span>
                      </>
                    ) : citation.verificationState === 'low_confidence' ? (
                      <>
                        <AlertTriangleIcon
                          className="size-3 text-amber-600 dark:text-amber-400"
                          aria-hidden="true"
                        />
                        <span>Verified · low-confidence OCR on page scan</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangleIcon
                          className="size-3 text-amber-600 dark:text-amber-400"
                          aria-hidden="true"
                        />
                        <span>Citation not yet verified</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          {(() => {
            const citation =
              cell.citations.find(
                (entry) =>
                  entry.verificationState === 'verified' ||
                  entry.verificationState === 'low_confidence',
              ) ?? cell.citations[0];
            const href = citationSourceHref(row, citation);
            if (href === null)
              return (
                <Button variant="outline" size="sm" disabled>
                  <FileTextIcon aria-hidden="true" />
                  Open at citation
                </Button>
              );
            return (
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href={href} />}
              >
                <FileTextIcon aria-hidden="true" />
                Open at citation
              </Button>
            );
          })()}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraftValue(cell.value ? formatValue(cell) : '');
              setDraftNote(cell.manualNote ?? '');
              setEditing(true);
            }}
            disabled={editing}
          >
            <PenLineIcon aria-hidden="true" />
            Edit manually
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={retrying || !onRetry}
            onClick={() => {
              if (!onRetry) return;
              setRetrying(true);
              void onRetry().finally(() => setRetrying(false));
            }}
          >
            <RotateCwIcon aria-hidden="true" />
            {retrying ? 'Retrying…' : 'Retry cell'}
          </Button>
        </div>
      </div>
    </aside>
  );
}
