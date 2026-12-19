'use client';

import { Fragment, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileTextIcon,
} from 'lucide-react';
import type { DocumentWaitActivityData } from '@lexon/contracts';
import { ActivitySection } from '@/components/chat/web-search-activity';

function outcomeCopy(outcome: 'ready' | 'timed_out' | 'failed' | undefined) {
  if (outcome === 'ready') return 'Ready';
  if (outcome === 'timed_out') return 'Not ready when the answer started';
  if (outcome === 'failed') return 'Could not be processed';
  return 'Waiting';
}

/** C1 composer-upload wait row. The receipt names user-visible outcomes only:
 * no polling, object-key, extraction-worker, or scanner vocabulary. */
export function DocumentWaitActivityRow({
  activity,
  defaultOpen = false,
}: {
  readonly activity: DocumentWaitActivityData;
  readonly defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const plural = activity.documents.length === 1 ? 'document' : 'documents';
  const unavailableCount = activity.documents.filter(
    (document) =>
      document.outcome !== undefined && document.outcome !== 'ready',
  ).length;
  const unavailable = unavailableCount > 0;

  if (activity.state === 'started')
    return (
      <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
        <span
          data-document-wait-activity
          aria-live="polite"
          className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
        >
          <FileTextIcon aria-hidden="true" className="size-[15px] shrink-0" />
          <span className="min-w-0 truncate animate-pulse">
            Waiting for {plural}…
          </span>
        </span>
      </div>
    );

  const failed = activity.state === 'error' || unavailable;
  const label =
    activity.state === 'error'
      ? `Stopped waiting for ${plural}`
      : unavailable
        ? plural === 'document'
          ? 'Document not ready'
          : unavailableCount === activity.documents.length
            ? 'Documents not ready'
            : 'Some documents not ready'
        : `${plural === 'document' ? 'Document' : 'Documents'} ready`;

  return (
    <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
      <button
        type="button"
        data-document-wait-activity
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
      >
        {failed ? (
          <CircleAlertIcon
            aria-hidden="true"
            className="size-[15px] shrink-0 text-(--lexon-red-text)"
          />
        ) : (
          <FileTextIcon aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">{label}</span>
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {expanded ? (
        <div data-document-wait-detail className="flex flex-col gap-2">
          <ActivitySection title="Documents">
            {activity.documents.map((document, index) => (
              <Fragment key={`${document.displayName}-${index}`}>
                <dt className="text-muted-foreground">
                  {document.displayName}
                </dt>
                <dd className="min-w-0 max-md:mb-1.5">
                  {outcomeCopy(document.outcome)}
                </dd>
              </Fragment>
            ))}
          </ActivitySection>
        </div>
      ) : null}
    </div>
  );
}
