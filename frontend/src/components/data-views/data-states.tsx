'use client';

import type { LucideIcon } from 'lucide-react';
import { useEffect, useState, type FC, type ReactNode } from 'react';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoResultsState,
} from '@/components/states';

/** The state of a data list, rendered inside its card. A failure is never an empty state. */
export const DataStates: FC<{
  status: 'loading' | 'empty' | 'no-results' | 'error' | 'ready';
  pageSize: number;
  onRetry: () => void;
  onReset: () => void;
  emptyText: string;
  emptyTitle?: string;
  emptyAction?: ReactNode;
  emptyIcon?: LucideIcon;
  query?: string;
  thing?: string;
}> = ({
  status,
  pageSize,
  onRetry,
  onReset,
  emptyText,
  emptyTitle = 'Nothing here yet',
  emptyAction,
  emptyIcon,
  query,
  thing = 'records',
}) => {
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (status !== 'error') setRetrying(false);
  }, [status]);

  if (status === 'ready') return null;
  if (status === 'loading')
    return (
      <LoadingState
        label={`Loading ${thing}`}
        layout="list"
        rows={pageSize}
      />
    );
  if (status === 'error') {
    const retry = () => {
      if (retrying) return;
      const result = onRetry() as unknown;
      if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        'then' in result &&
        typeof result.then === 'function'
      ) {
        setRetrying(true);
        void Promise.resolve(result).then(
          () => setRetrying(false),
          () => setRetrying(false),
        );
      }
    };
    return (
      <div className="px-4 pt-4 pb-5 md:px-5">
        <ErrorState
          layout="list"
          thing={thing}
          onRetry={retry}
          retrying={retrying}
        />
      </div>
    );
  }
  if (status === 'no-results')
    return (
      <NoResultsState
        layout="list"
        thing={thing}
        query={query}
        onReset={onReset}
      />
    );
  return (
    <EmptyState
      layout="list"
      title={emptyTitle}
      description={emptyText}
      action={emptyAction}
      {...(emptyIcon ? { icon: emptyIcon } : {})}
    />
  );
};
