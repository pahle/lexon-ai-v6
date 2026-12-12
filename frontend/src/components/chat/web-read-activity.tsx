'use client';

import { useState } from 'react';
import {
  BookOpenIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
} from 'lucide-react';
import type { WebReadActivityData } from '@lexon/contracts';
import {
  ActivitySection,
  hostnameOf,
} from '@/components/chat/web-search-activity';

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 max-md:mb-1.5">{value}</dd>
    </>
  );
}

/** r25 page-read activity row: in-progress shimmers the host being read;
 * done names the host with the final post-redirect location in the detail.
 * The read surface never renders the raw URL inline — the hostname is the
 * trust signal, the detail carries the final URL for verification. */
export function WebReadActivityRow({
  activity,
  defaultOpen = false,
}: {
  readonly activity: WebReadActivityData;
  readonly defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const host = hostnameOf(activity.finalUrl ?? activity.url);

  if (activity.state === 'started')
    return (
      <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
        <span
          data-web-read-running
          aria-live="polite"
          className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
        >
          <BookOpenIcon aria-hidden="true" className="size-[15px] shrink-0" />
          <span className="min-w-0 truncate animate-pulse">
            Reading {host}…
          </span>
        </span>
      </div>
    );

  const failed = activity.state === 'error';
  return (
    <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
      <button
        type="button"
        data-web-read-activity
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
          <BookOpenIcon aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">
          {failed ? (
            <>
              Couldn’t read{' '}
              <strong className="text-foreground font-medium">{host}</strong>
            </>
          ) : activity.title ? (
            <>
              Read {host} —{' '}
              <strong className="text-foreground font-medium">
                {activity.title}
              </strong>
            </>
          ) : (
            <>
              Read{' '}
              <strong className="text-foreground font-medium">{host}</strong>
            </>
          )}
        </span>
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {expanded ? (
        <div data-web-read-detail className="flex flex-col gap-2">
          <ActivitySection title="Page">
            {activity.title ? (
              <Field label="Title" value={activity.title} />
            ) : null}
            <Field
              label="Host"
              value={
                <strong className="text-foreground font-medium">{host}</strong>
              }
            />
            {activity.finalUrl && activity.finalUrl !== activity.url ? (
              <Field label="Final address" value={activity.finalUrl} />
            ) : null}
            {failed && activity.errorKind ? (
              <Field label="Error" value={activity.errorKind} />
            ) : null}
          </ActivitySection>
        </div>
      ) : null}
    </div>
  );
}
