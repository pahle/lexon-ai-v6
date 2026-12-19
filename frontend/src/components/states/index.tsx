import {
  CircleAlertIcon,
  InboxIcon,
  LockIcon,
  RefreshCwIcon,
  SearchXIcon,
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
import { presentError } from '@/lib/errors/present-error';
import { cn } from '@/lib/utils';
import { StatusPage, type StatusAction } from './status-page';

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

export type LoadingStateProps = {
  label: string;
  layout?: StateLayout;
  rows?: number;
  className?: string;
};

const rowWidths = ['w-[52%]', 'w-[38%]', 'w-[64%]', 'w-[45%]', 'w-[58%]'];

export function LoadingState({
  label,
  layout = 'page',
  rows = 3,
  className,
}: LoadingStateProps) {
  const skeletonRows = Array.from(
    { length: Math.max(rows, 0) },
    (_, index) => index,
  );
  return (
    <div
      data-slot="loading-state"
      data-layout={layout}
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('min-w-0', className)}
    >
      <span className="sr-only">{label}</span>
      {layout === 'page' ? (
        <div
          aria-hidden="true"
          className="flex w-full flex-col gap-5 px-1 py-2"
        >
          <Skeleton
            data-slot="loading-state-title"
            className="h-7 w-48 rounded-[8px]"
          />
          <div className="flex flex-col gap-4">
            {skeletonRows.map((row) => (
              <div
                key={row}
                data-slot="loading-state-row"
                className="flex flex-col gap-2"
              >
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-full max-w-[360px] rounded-[8px]" />
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {layout === 'list' ? (
        <div aria-hidden="true" className="flex w-full flex-col">
          {skeletonRows.map((row) => (
            <div
              key={row}
              data-slot="loading-state-row"
              className="flex min-h-12 items-center gap-3 border-b border-border px-2 last:border-b-0"
            >
              <Skeleton className="size-8 shrink-0 rounded-[8px]" />
              <div
                data-slot="data-skeleton-row"
                className="flex min-w-0 flex-1 flex-col gap-1.5"
              >
                <Skeleton
                  className={cn('h-3', rowWidths[row % rowWidths.length])}
                />
                <Skeleton className="h-3 w-[28%] opacity-70" />
              </div>
              <Skeleton className="h-3 w-14 shrink-0" />
            </div>
          ))}
        </div>
      ) : null}
      {layout === 'inline' ? (
        <div aria-hidden="true" className="py-1">
          <Skeleton className="h-3 w-24" />
        </div>
      ) : null}
    </div>
  );
}

export type EmptyStateProps = {
  title: string;
  description: string;
  icon?: LucideIcon;
  action?: ReactNode;
  layout?: StateLayout;
  headingLevel?: 2 | 3;
  className?: string;
};

export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  action,
  layout = 'page',
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  if (layout === 'inline') {
    return (
      <p
        data-slot="empty-state"
        data-layout="inline"
        className={cn(
          'min-w-0 text-[13px] leading-5 text-muted-foreground text-wrap wrap-anywhere',
          className,
        )}
      >
        {title}. {description}
      </p>
    );
  }

  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  return (
    <Empty
      className={cn(
        'gap-1.5 rounded-none border-0 p-0 px-5 text-center',
        layout === 'page' ? 'py-14' : 'pt-10 pb-11',
        className,
      )}
    >
      <div data-slot="empty-state" data-layout={layout} className="contents">
        <EmptyHeader className="max-w-[360px] gap-1.5">
          <EmptyMedia variant="icon" className="mb-1">
            <Icon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle
            className={cn(
              layout === 'page' ? 'text-base' : 'text-[15px]',
              'font-semibold leading-[normal] tracking-normal text-wrap wrap-anywhere',
            )}
          >
            <Heading className="contents">{title}</Heading>
          </EmptyTitle>
          <EmptyDescription className="text-[13px] leading-normal text-wrap wrap-anywhere">
            {description}
          </EmptyDescription>
        </EmptyHeader>
        {action ? <EmptyContent className="mt-2">{action}</EmptyContent> : null}
      </div>
    </Empty>
  );
}

export type NoResultsStateProps = {
  thing: string;
  query?: string | undefined;
  onReset?: () => void;
  layout?: StateLayout;
  className?: string;
};

export function NoResultsState({
  thing,
  query,
  onReset,
  layout = 'list',
  className,
}: NoResultsStateProps) {
  const trimmedQuery = query?.trim();
  const title = trimmedQuery
    ? `No ${thing} match “${trimmedQuery}”`
    : `No ${thing} match these filters`;

  if (layout === 'inline') {
    return (
      <p
        data-slot="no-results-state"
        data-layout="inline"
        className={cn(
          'min-w-0 text-[13px] leading-5 text-muted-foreground text-wrap wrap-anywhere',
          className,
        )}
      >
        {title}. Try other words
        {onReset ? (
          <>
            {' '}
            or{' '}
            <button
              type="button"
              onClick={onReset}
              className="cursor-pointer font-medium text-foreground underline underline-offset-2"
            >
              Reset filters
            </button>
          </>
        ) : null}
        .
      </p>
    );
  }

  return (
    <Empty
      className={cn(
        'gap-1.5 rounded-none border-0 p-0 px-5 text-center',
        layout === 'page' ? 'py-14' : 'pt-10 pb-11',
        className,
      )}
    >
      <div
        data-slot="no-results-state"
        data-layout={layout}
        className="contents"
      >
        <EmptyHeader className="max-w-[360px] gap-1.5">
          <EmptyMedia variant="icon" className="mb-1">
            <SearchXIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle
            className={cn(
              layout === 'page' ? 'text-base' : 'text-[15px]',
              'font-semibold leading-[normal] tracking-normal text-wrap wrap-anywhere',
            )}
          >
            {title}
          </EmptyTitle>
          <EmptyDescription className="text-[13px] leading-5">
            Try other words or reset the filters.
          </EmptyDescription>
        </EmptyHeader>
        {onReset ? (
          <EmptyContent className="mt-2">
            <Button type="button" variant="outline" size="sm" onClick={onReset}>
              <XIcon data-icon="inline-start" aria-hidden="true" />
              Reset filters
            </Button>
          </EmptyContent>
        ) : null}
      </div>
    </Empty>
  );
}

export type ErrorStateProps = {
  thing: string;
  onRetry?: () => void;
  retrying?: boolean;
  error?: unknown;
  layout?: StateLayout;
  className?: string;
};

export function ErrorState({
  thing,
  onRetry,
  retrying = false,
  error,
  layout = 'list',
  className,
}: ErrorStateProps) {
  const presented = presentError({
    error,
    context: layout,
    area: 'workspace',
    subject: thing,
  });
  // Track 0's presenter stub only interpolates subjects for page/list. Keep
  // the canonical inline copy truthful while Track E replaces the presenter.
  const body =
    layout === 'inline' &&
    presented.body === 'We could not complete this. Try again.'
      ? `We could not load ${thing}. Try again.`
      : presented.body;
  const retry = onRetry ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0"
      disabled={retrying}
      aria-busy={retrying || undefined}
      onClick={onRetry}
    >
      <RefreshCwIcon
        data-icon="inline-start"
        aria-hidden="true"
        className={cn(retrying && 'animate-spin')}
      />
      Try again
    </Button>
  ) : null;

  if (layout === 'inline') {
    return (
      <p
        data-slot="error-state"
        data-layout="inline"
        role="alert"
        className={cn(
          'min-w-0 px-2 py-1 text-[13px] leading-[1.5] text-muted-foreground text-wrap wrap-anywhere',
          className,
        )}
      >
        {body}
        {onRetry ? (
          <>
            {' '}
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              aria-busy={retrying || undefined}
              className="cursor-pointer font-medium text-foreground underline underline-offset-2 disabled:cursor-default disabled:opacity-60"
            >
              Try again
            </button>
          </>
        ) : null}
      </p>
    );
  }

  return (
    <div
      data-slot="error-state"
      data-layout={layout}
      role="alert"
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-[12px] border border-border bg-muted py-2.5 pr-2.5 pl-3.5 text-[15px] leading-5',
        className,
      )}
    >
      <CircleAlertIcon
        className="size-[18px] shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 text-wrap wrap-anywhere">{body}</span>
      {retry}
    </div>
  );
}

export type NoAccessStateProps = {
  layout: 'route' | 'inline';
  title?: string;
  text?: string;
  action?: StatusAction;
  className?: string;
};

export function NoAccessState({
  layout,
  title = 'No access',
  text = 'You do not have access to this page.',
  action = { label: 'Go to workspace', href: '/workspace' },
  className,
}: NoAccessStateProps) {
  if (layout === 'inline') {
    return (
      <p
        data-slot="no-access-state"
        data-layout="inline"
        role="alert"
        className={cn(
          'flex min-w-0 items-start gap-1.5 text-[13px] leading-5 text-muted-foreground text-wrap wrap-anywhere',
          className,
        )}
      >
        <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{text}</span>
      </p>
    );
  }
  return (
    <StatusPage
      icon={<LockIcon aria-hidden="true" />}
      title={title}
      text={text}
      action={action}
    />
  );
}
