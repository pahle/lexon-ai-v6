'use client';

import { BrainIcon, CheckCircle2Icon, ChevronRightIcon } from 'lucide-react';
import { useState, type FC } from 'react';
import type {
  DocumentEditCard,
  DocumentEditDecisionInput,
  EditorRevisionAnchor,
} from '@lexon/contracts';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export const DocumentEditDecisionCard: FC<{
  readonly edit: DocumentEditCard;
  readonly onDecide: (
    editId: string,
    decision: DocumentEditDecisionInput['decision'],
  ) => Promise<void>;
  readonly onJump: (anchor: EditorRevisionAnchor) => void;
  readonly documentName?: string | undefined;
}> = ({ edit, onDecide, onJump, documentName }) => {
  const [pendingDecision, setPendingDecision] = useState<
    'accept' | 'reject' | null
  >(null);
  const [failed, setFailed] = useState(false);
  const [completedDecision, setCompletedDecision] = useState<
    'accept' | 'reject' | null
  >(null);
  const pending = edit.status === 'pending';
  const send = (decision: 'accept' | 'reject') => {
    if (pendingDecision !== null || completedDecision !== null) return;
    setPendingDecision(decision);
    setFailed(false);
    void onDecide(edit.editId, decision)
      .then(() => setCompletedDecision(decision))
      .catch(() => setFailed(true))
      .finally(() => setPendingDecision(null));
  };
  const statusLabel =
    edit.status === 'pending'
      ? 'Pending'
      : edit.status === 'accepted'
        ? 'Accepted'
        : edit.status === 'rejected'
          ? 'Rejected'
          : 'Stale';
  return (
    <article
      data-document-edit-card
      className="border-border bg-card flex max-w-[680px] flex-col gap-2.5 rounded-[14px] border p-3"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium">
        {edit.status === 'accepted' ? (
          <CheckCircle2Icon className="size-4" aria-hidden />
        ) : (
          <BrainIcon className="size-4" aria-hidden />
        )}
        Document edit {pending ? 'ready for review' : statusLabel.toLowerCase()}
      </h3>
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <span
          className={cn(
            'inline-flex h-5 items-center rounded-full border px-2',
            pending && 'border-primary text-(--lexon-red-text) bg-primary/5',
          )}
        >
          {statusLabel}
        </span>
        {documentName ? <span>{documentName}</span> : null}
        <span>{plural(edit.revisionAnchor.revisions.length, 'revision')}</span>
      </div>
      {edit.reasonSummary ? (
        <p className="text-sm leading-[1.5]">{edit.reasonSummary}</p>
      ) : null}
      <button
        type="button"
        className="text-(--lexon-red-text) inline-flex min-h-6 items-center gap-1 self-start text-[13px] font-medium"
        onClick={() => onJump(edit.revisionAnchor)}
      >
        <ChevronRightIcon className="size-3.5" aria-hidden />
        Open document at revision
      </button>
      {failed ? (
        <p role="alert" className="text-destructive text-sm">
          The edit decision could not be saved. Try again.
        </p>
      ) : null}
      {pending ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pendingDecision !== null || completedDecision !== null}
            onClick={() => send('reject')}
          >
            {pendingDecision === 'reject' ? 'Rejecting…' : 'Reject edit'}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={pendingDecision !== null || completedDecision !== null}
            onClick={() => send('accept')}
          >
            {pendingDecision === 'accept' ? 'Accepting…' : 'Accept edit'}
          </Button>
        </div>
      ) : edit.decidedAt ? (
        <div className="text-muted-foreground text-xs">
          {statusLabel} {new Date(edit.decidedAt).toLocaleString('en-GB')}
        </div>
      ) : null}
    </article>
  );
};
