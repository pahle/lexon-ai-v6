// Track 0 stub of the canonical states kit (spec §3.4). Track C replaces internals, not props.
import {
  InboxIcon,
  LockIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import {
  InlineListFailure,
  ListFailure,
} from '@/components/states/list-failure';
import {
  EmptyState as PageEmptyState,
  LoadingState as PageLoadingState,
} from '@/components/states/page-states';
import { StatusPage, type StatusAction } from '@/components/states/status-page';

export {
  StatusPage,
  StandaloneStatusPage,
  type StatusAction,
  type StatusPageProps,
} from './status-page';

export type StateLayout = 'page' | 'list' | 'inline';
export type ListStateKind =
  'loading' | 'empty' | 'no-results' | 'error' | 'ready';

export function resolveListState(input: {
  isPending: boolean;
  isError: boolean;
  itemCount: number;
  filtered: boolean;
}): ListStateKind {
  if (input.isError) return 'error';
  if (input.isPending) return 'loading';
  if (input.itemCount === 0) return input.filtered ? 'no-results' : 'empty';
  return 'ready';
}

const widths = [58, 44, 64, 50, 40];

export function LoadingState({
  label,
  layout = 'page',
  rows = 3,
}: {
  label: string;
  layout?: StateLayout;
  rows?: number;
}) {
  if (layout === 'page') return <PageLoadingState message={label} />;
  if (layout === 'inline')
    return (
      <div role="status">
        <span className="sr-only">{label}</span>
        <Skeleton aria-hidden="true" className="w-24" />
      </div>
    );
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          data-slot="data-skeleton-row"
          className="border-border flex h-12 items-center gap-6 border-b px-5 last:border-b-0"
        >
          {[0, 1, 2].map((cell) => (
            <Skeleton
              key={cell}
              className="h-3.5"
              style={{ width: `${widths[(index + cell) % widths.length]}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  action,
  layout = 'page',
  headingLevel = 2,
}: {
  title: string;
  description: string;
  icon?: LucideIcon;
  action?: ReactNode;
  layout?: StateLayout;
  headingLevel?: 2 | 3;
}) {
  if (layout === 'page')
    return (
      <PageEmptyState
        title={title}
        description={description}
        action={action}
        headingLevel={headingLevel}
      />
    );
  return (
    <Empty className="gap-1.5 rounded-none p-0 px-5 pt-10 pb-11">
      <EmptyHeader className="max-w-[360px] gap-1.5">
        <EmptyMedia variant="icon" className="mb-1 size-10 rounded-[10px]">
          <Icon className="size-5" aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle className="text-[15px] leading-[normal] font-semibold tracking-normal">
          {title}
        </EmptyTitle>
        <EmptyDescription className="text-[13px] leading-normal">
          {description}
        </EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent className="mt-2">{action}</EmptyContent> : null}
    </Empty>
  );
}

export function NoResultsState({
  thing,
  query,
  onReset,
  layout = 'list',
}: {
  thing: string;
  query?: string;
  onReset: () => void;
  layout?: StateLayout;
}) {
  const compact = layout === 'inline';
  return (
    <Empty
      className={
        compact
          ? 'gap-1.5 rounded-none p-0 px-2 py-3'
          : 'gap-1.5 rounded-none p-0 px-5 pt-10 pb-11'
      }
    >
      <EmptyHeader className="max-w-[360px] gap-1.5">
        <EmptyMedia variant="icon" className="mb-1 size-10 rounded-[10px]">
          <SearchIcon className="size-5" aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle className="text-[15px] leading-[normal] font-semibold tracking-normal">
          {query
            ? `No ${thing} match “${query}”`
            : `No ${thing} match these filters`}
        </EmptyTitle>
        <EmptyDescription className="text-[13px] leading-normal">
          Try other words or reset the filters.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="mt-2">
        <Button type="button" variant="outline" onClick={onReset}>
          <XIcon className="size-3.5" aria-hidden="true" />
          Reset filters
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export function ErrorState({
  thing,
  onRetry,
  layout = 'list',
}: {
  thing: string;
  onRetry?: () => void;
  retrying?: boolean;
  error?: unknown;
  layout?: StateLayout;
}) {
  // `retrying` and `error` are final props but unused in this Track 0 stub.
  if (!onRetry) return <p role="alert">We could not load {thing}.</p>;
  if (layout === 'inline')
    return <InlineListFailure thing={thing} onRetry={onRetry} />;
  return <ListFailure thing={thing} onRetry={onRetry} />;
}

export function NoAccessState({
  layout,
  title = 'No access',
  text = 'You do not have access to this page.',
  action = { label: 'Go to workspace', href: '/workspace' },
}: {
  layout: 'route' | 'inline';
  title?: string;
  text?: string;
  action?: StatusAction;
}) {
  if (layout === 'inline')
    return (
      <p
        role="alert"
        className="text-muted-foreground flex items-center gap-1.5 text-[13px] leading-[1.5]"
      >
        <LockIcon className="size-4 shrink-0" aria-hidden="true" />
        {text}
      </p>
    );
  return (
    <StatusPage icon={<LockIcon />} title={title} text={text} action={action} />
  );
}
