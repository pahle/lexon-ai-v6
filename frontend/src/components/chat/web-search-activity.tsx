'use client';

import { Fragment, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  SearchIcon,
} from 'lucide-react';
import type { WebSearchActivityData } from '@lexon/contracts';

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Fragment>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 max-md:mb-1.5">{value}</dd>
    </Fragment>
  );
}

export function ActivitySection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-muted flex flex-col rounded-xl px-3.5 pt-2.5 pb-3 text-sm leading-normal">
      <p className="text-muted-foreground mb-1.5 text-[12.5px] font-medium">
        {title}
      </p>
      <dl className="grid grid-cols-[230px_1fr] gap-x-4 gap-y-1 max-md:grid-cols-1 max-md:gap-0">
        {children}
      </dl>
    </div>
  );
}

/** r25 web-search activity row: the same quiet one-line disclosure language
 * as the document-search row. Sources render as titles with hostnames in
 * foreground weight — never raw URLs — because the hostname is the
 * trust-relevant signal. Queries are conversation content and may render;
 * the row is provenance, not navigation. */
export function WebSearchActivityRow({
  activity,
  defaultOpen = false,
}: {
  readonly activity: WebSearchActivityData;
  readonly defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const countLabel =
    activity.results.length === 1
      ? '1 source'
      : `${activity.results.length} sources`;

  if (activity.state === 'started')
    return (
      <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
        <span
          data-web-search-running
          aria-live="polite"
          className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
        >
          <SearchIcon aria-hidden="true" className="size-[15px] shrink-0" />
          <span className="min-w-0 truncate animate-pulse">
            Searching the web for “{activity.query}”…
          </span>
        </span>
      </div>
    );

  const failed = activity.state === 'error';
  return (
    <div className="my-1 flex max-w-[640px] flex-col gap-2.5">
      <button
        type="button"
        data-web-search-activity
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
          <SearchIcon aria-hidden="true" className="size-[15px] shrink-0" />
        )}
        <span className="min-w-0 truncate">
          {failed ? (
            'Web search unavailable'
          ) : (
            <>
              Searched the web:{' '}
              <strong className="text-foreground font-medium">
                {countLabel}
              </strong>
            </>
          )}
        </span>
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {expanded ? (
        <div data-web-search-detail className="flex flex-col gap-2">
          <ActivitySection title="Query">
            <Field label="Search" value={activity.query} />
            <Field
              label="Provider"
              value="Tavily — queries leave Lexon infrastructure"
            />
            {failed && activity.errorKind ? (
              <Field label="Error" value={activity.errorKind} />
            ) : null}
          </ActivitySection>
          {!failed && activity.results.length > 0 ? (
            <ActivitySection title="Sources">
              {activity.results.map((result, index) => (
                <Field
                  key={`${result.url}-${index}`}
                  label={`${index + 1}`}
                  value={
                    <a
                      href={result.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-foreground underline decoration-muted-foreground/40 underline-offset-2"
                    >
                      {result.title}
                      {' · '}
                      <strong className="font-medium">
                        {hostnameOf(result.url)}
                      </strong>
                    </a>
                  }
                />
              ))}
            </ActivitySection>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
