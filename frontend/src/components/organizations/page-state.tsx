'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Page } from '@lexon/contracts';
import {
  createIdentityClient,
  IdentityClientError,
  SLUG_TAKEN_MESSAGE,
} from '../../lib/identity-client';
import { SessionBoundary } from '../auth/session-boundary';
import { Button } from '../ui/button';
import { ErrorState, NoAccessState } from '@/components/states';
import { presentError, toApiFailure } from '@/lib/errors/present-error';
import { authLinkClass } from '../auth/auth-parts';
export const identityApi = createIdentityClient({ baseUrl: '/api' });
export function identityMessage(error: unknown): string {
  if (error instanceof IdentityClientError && error.code === 'ORG_SLUG_TAKEN')
    return SLUG_TAKEN_MESSAGE;
  if (error instanceof IdentityClientError && error.code === 'ORG_LAST_OWNER')
    return 'Promote another owner before leaving or removing the last owner.';
  if (
    error instanceof IdentityClientError &&
    error.code === 'AUTH_REAUTH_REQUIRED'
  )
    return 'Confirm your identity in account security, then try again.';
  return presentError({
    error,
    context: 'action',
    area: 'organizations',
    operation: 'save',
  }).body;
}
export function QueryFailure({
  error,
  list,
}: {
  error: unknown;
  /** A list that failed to load: show the error row with Try again. */
  list?: { thing: string; onRetry: () => void };
}) {
  const failure = toApiFailure(error);
  const presented = presentError({
    error,
    context: list ? 'list' : 'page',
    area: 'organizations',
    subject: list?.thing ?? 'organizations',
    operation: 'load',
  });
  if (presented.category === 'forbidden')
    return (
      <>
        <NoAccessState layout="inline" text={presented.body} />
        <nav
          className="flex flex-wrap gap-2 px-6 pb-6"
          aria-label="Access options"
        >
          <a
            className={authLinkClass}
            href="/two-factor?returnTo=%2Fworkspace%3Fsettings%3Dsecurity"
          >
            Verify your sign-in
          </a>
          <a className={authLinkClass} href="/workspace?settings=security">
            Account security
          </a>
          <a className={authLinkClass} href="/workspace">
            Return to workspace
          </a>
        </nav>
      </>
    );
  if (list && failure.code !== 'AUTH_REQUIRED' && failure.status !== 401)
    return (
      <ErrorState
        layout="list"
        thing={list.thing}
        onRetry={list.onRetry}
        error={error}
      />
    );
  return (
    <SessionBoundary
      embedded
      state={
        error instanceof IdentityClientError && error.status === 401
          ? 'expired'
          : 'unavailable'
      }
    >
      {null}
    </SessionBoundary>
  );
}
/**
 * The form alert for a failed save: the draft is still on screen, so say so.
 * A failure that needs a specific action (confirm identity) keeps its own text.
 */
export function saveFailureMessage(thing: string, error: unknown): string {
  if (
    error instanceof IdentityClientError &&
    error.code === 'AUTH_REAUTH_REQUIRED'
  )
    return identityMessage(error);
  return presentError({
    error,
    context: 'action',
    area: 'organizations',
    subject: thing,
    operation: 'save',
  }).body;
}
export function useCursorPage<T>(
  key: readonly unknown[],
  load: (cursor?: string) => Promise<Page<T>>,
  enabled = true,
) {
  const [cursor, setCursor] = useState<string | undefined>();
  const query = useQuery({
    queryKey: [...key, cursor ?? 'start'],
    queryFn: () => load(cursor),
    enabled,
    retry: false,
  });
  const firstPage = () => setCursor(undefined);
  const nextPage = () => {
    const nextCursor = query.data?.pageInfo.nextCursor;
    if (nextCursor) setCursor(nextCursor);
  };
  return {
    query,
    canGoToFirstPage: cursor !== undefined,
    canGoToNextPage: Boolean(query.data?.pageInfo.nextCursor),
    firstPage,
    nextPage,
    pagination: (
      <div className="flex gap-2">
        {cursor !== undefined ? (
          <Button variant="outline" onClick={firstPage}>
            First page
          </Button>
        ) : null}
        {query.data?.pageInfo.nextCursor ? (
          <Button variant="outline" onClick={nextPage}>
            Next page
          </Button>
        ) : null}
      </div>
    ),
  };
}
