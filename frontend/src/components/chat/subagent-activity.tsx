'use client';

import { Fragment, useId, useState } from 'react';
import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleStopIcon,
  ClockIcon,
  SearchIcon,
} from 'lucide-react';
import type {
  SubagentMessageActivityData,
  SubagentStreamData,
} from '@lexon/contracts';
import { MarkdownText } from '@/components/chat/markdown-text';
import { cn } from '@/lib/utils';

export type SubagentActivityData =
  SubagentStreamData | SubagentMessageActivityData;

const stepCeilings = {
  quick: 10,
  standard: 20,
  deep: 35,
} as const;

const effortLabels = {
  quick: 'Quick',
  standard: 'Standard',
  deep: 'Deep',
} as const;

function plural(count: number, singular: string, pluralized = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralized}`;
}

function isCanonical(
  activity: SubagentActivityData,
): activity is SubagentMessageActivityData {
  return 'task' in activity;
}

function isActive(activity: SubagentActivityData) {
  return activity.status === 'queued' || activity.status === 'running';
}

function stepCopy(activity: SubagentActivityData) {
  const ceiling = stepCeilings[activity.effort];
  if (activity.stepCount === 0)
    return activity.activity?.toLocaleLowerCase('en-US') ?? 'starting';
  return `step ${activity.stepCount} of ${ceiling}`;
}

function rowStatusCopy(activity: SubagentActivityData) {
  switch (activity.status) {
    case 'queued':
      return 'queued';
    case 'running':
      return stepCopy(activity);
    case 'completed':
      return `completed in ${plural(activity.stepCount, 'step')}`;
    case 'incomplete':
      return 'stopped at its limit · partial brief';
    case 'failed':
      return 'couldn’t finish';
    case 'cancelled':
      return 'stopped';
    case 'refused':
      return 'couldn’t finish';
  }
}

function terminalHeaderParts(
  status: SubagentActivityData['status'],
  count: number,
) {
  if (count !== 1)
    return {
      prefix: '',
      emphasis: plural(count, 'subagent'),
      suffix: ' finished',
    };
  const suffix =
    status === 'incomplete'
      ? ' stopped at its limit'
      : status === 'failed' || status === 'refused'
        ? ' couldn’t finish'
        : status === 'cancelled'
          ? ' stopped'
          : ' finished';
  return { prefix: '', emphasis: '1 subagent', suffix };
}

function groupHeaderParts(activities: readonly SubagentActivityData[]) {
  const count = activities.length;
  const running = activities.filter(
    (activity) => activity.status === 'running',
  ).length;
  const queued = activities.filter(
    (activity) => activity.status === 'queued',
  ).length;
  if (running + queued > 0) {
    return {
      prefix: 'Started ',
      emphasis: count === 1 ? 'a subagent' : plural(count, 'subagent'),
      suffix: queued > 0 ? ` — ${running} running, ${queued} queued` : '',
    };
  }
  return terminalHeaderParts(activities[0]?.status ?? 'completed', count);
}

function StatusIcon({ activity }: { readonly activity: SubagentActivityData }) {
  const className = cn(
    'size-[15px] shrink-0',
    activity.status === 'failed' ||
      activity.status === 'incomplete' ||
      activity.status === 'refused'
      ? 'text-(--lexon-red-text)'
      : undefined,
  );
  switch (activity.status) {
    case 'queued':
      return <ClockIcon aria-hidden="true" className={className} />;
    case 'running':
      return <SearchIcon aria-hidden="true" className={className} />;
    case 'completed':
      return <CircleCheckIcon aria-hidden="true" className={className} />;
    case 'cancelled':
      return <CircleStopIcon aria-hidden="true" className={className} />;
    default:
      return <CircleAlertIcon aria-hidden="true" className={className} />;
  }
}

function Field({
  label,
  value,
}: {
  readonly label: string;
  readonly value: React.ReactNode;
}) {
  return (
    <Fragment>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 max-md:mb-1.5">{value}</dd>
    </Fragment>
  );
}

function DetailSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="bg-muted flex flex-col rounded-xl px-3.5 pt-2.5 pb-3 text-sm leading-normal">
      <p className="text-muted-foreground mb-1.5 text-[12.5px] font-medium">
        {title}
      </p>
      {children}
    </div>
  );
}

function progressCopy(activity: SubagentActivityData) {
  if (activity.status === 'completed')
    return `Completed in ${plural(activity.stepCount, 'step')}`;
  if (activity.status === 'incomplete')
    return (
      activity.outcomeSummary ??
      `Stopped at the step limit after ${plural(activity.stepCount, 'step')}`
    );
  if (activity.status === 'failed') return 'Couldn’t finish';
  if (activity.status === 'cancelled') return 'Stopped';
  if (activity.status === 'refused') return 'Couldn’t finish';
  if (activity.status === 'queued') return 'Queued';
  return stepCopy(activity);
}

function SubagentDetail({
  activity,
  id,
}: {
  readonly activity: SubagentActivityData;
  readonly id: string;
}) {
  const canonical = isCanonical(activity);
  const activityDetail = canonical
    ? (activity.activitySummary ?? activity.activity)
    : activity.activity;
  return (
    <div
      id={id}
      data-subagent-detail
      className="flex max-w-[640px] flex-col gap-2 pb-1"
    >
      {canonical && activity.task ? (
        <DetailSection title="Task">
          <p className="m-0 whitespace-pre-wrap">{activity.task}</p>
        </DetailSection>
      ) : null}
      <DetailSection title="Progress">
        <dl className="grid grid-cols-[230px_1fr] gap-x-4 gap-y-1 max-md:grid-cols-1 max-md:gap-0">
          <Field
            label="Effort"
            value={`${effortLabels[activity.effort]} · ${stepCeilings[activity.effort]} step ceiling`}
          />
          {activityDetail ? (
            <Field label="Activity" value={activityDetail} />
          ) : null}
          <Field
            label={isActive(activity) ? 'Progress' : 'Finished'}
            value={progressCopy(activity)}
          />
          {activity.model ? (
            <Field label="Model" value={activity.model} />
          ) : null}
        </dl>
      </DetailSection>
      {canonical && activity.brief ? (
        <div className="bg-muted rounded-xl px-3.5 pt-2.5 pb-3 text-sm leading-[1.55] [&_.aui-md]:gap-0 [&_.aui-md>*:last-child]:mb-0">
          <p className="text-muted-foreground mb-1.5 text-[12.5px] font-medium">
            Returned brief
          </p>
          <MarkdownText source={activity.brief} />
        </div>
      ) : null}
    </div>
  );
}

function SubagentRow({
  activity,
}: {
  readonly activity: SubagentActivityData;
}) {
  const [expanded, setExpanded] = useState(false);
  const reactId = useId();
  const detailId = `subagent-detail-${reactId.replaceAll(':', '')}`;
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const destructive =
    activity.status === 'failed' ||
    activity.status === 'incomplete' ||
    activity.status === 'refused';
  const active = isActive(activity);
  const label = (
    <>
      <StatusIcon activity={activity} />
      <span
        className={cn(
          'min-w-0 truncate',
          activity.status === 'running' && 'animate-pulse',
        )}
      >
        {activity.title} · {effortLabels[activity.effort]} ·{' '}
        {active ? (
          rowStatusCopy(activity)
        ) : (
          <strong
            className={cn(
              'font-medium',
              destructive ? 'text-(--lexon-red-text)' : 'text-foreground',
            )}
          >
            {rowStatusCopy(activity)}
          </strong>
        )}
      </span>
    </>
  );
  if (active)
    return (
      <div className="flex flex-col gap-2">
        <span
          data-subagent-row
          aria-live="polite"
          className="text-muted-foreground inline-flex max-w-full items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]"
        >
          {label}
        </span>
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        data-subagent-row
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={() => setExpanded((open) => !open)}
        className={cn(
          'text-muted-foreground inline-flex max-w-full cursor-pointer items-center gap-[7px] self-start text-left text-[15px] leading-[1.5]',
          destructive && 'text-(--lexon-red-text)',
        )}
      >
        {label}
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {expanded ? <SubagentDetail activity={activity} id={detailId} /> : null}
    </div>
  );
}

type StructuralDataPart = {
  readonly type?: unknown;
  readonly name?: unknown;
  readonly data?: unknown;
};

function isSubagentActivityData(value: unknown): value is SubagentActivityData {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as {
    delegationId?: unknown;
    operationId?: unknown;
    parentRunId?: unknown;
    title?: unknown;
    effort?: unknown;
    status?: unknown;
    stepCount?: unknown;
  };
  return (
    typeof candidate.delegationId === 'string' &&
    typeof candidate.operationId === 'string' &&
    typeof candidate.parentRunId === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.effort === 'string' &&
    typeof candidate.status === 'string' &&
    typeof candidate.stepCount === 'number'
  );
}

/** Repeated live frames share one delegation id. Keep first-seen row order,
 * replace each row with the newest projection, and let canonical terminal
 * hydration supersede live metadata-only rows. */
export function mergeSubagentActivities(
  parts: readonly StructuralDataPart[],
): SubagentActivityData[] {
  const merged: SubagentActivityData[] = [];
  const positions = new Map<string, number>();
  for (const part of parts) {
    if (part.type !== 'data' || part.name !== 'subagent') continue;
    if (!isSubagentActivityData(part.data)) continue;
    const position = positions.get(part.data.delegationId);
    if (position === undefined) {
      positions.set(part.data.delegationId, merged.length);
      merged.push(part.data);
    } else {
      merged[position] = part.data;
    }
  }
  return merged;
}

/** r29 subagent activity group. Live frames carry only bounded progress
 * metadata; canonical history rows may expose the validated task and bounded
 * returned brief through the same disclosure structure. */
export function SubagentActivityGroup({
  activities,
}: {
  readonly activities: readonly SubagentActivityData[];
}) {
  if (activities.length === 0) return null;
  const header = groupHeaderParts(activities);
  return (
    <div
      data-subagent-activity
      className="mt-0.5 mb-1 flex max-w-[640px] flex-col gap-1.5 self-stretch"
    >
      <div className="text-muted-foreground flex items-center gap-[7px] px-0.5 text-[13px]">
        <BrainIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span>
          {header.prefix}
          <strong className="text-foreground font-medium">
            {header.emphasis}
          </strong>
          {header.suffix}
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        {activities.map((activity) => (
          <SubagentRow key={activity.delegationId} activity={activity} />
        ))}
      </div>
    </div>
  );
}
