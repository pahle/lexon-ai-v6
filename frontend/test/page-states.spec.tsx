import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoAccessState,
} from '../src/components/states/page-states';
import { PageHeader } from '../src/components/shell/page-header';
import {
  identityMessage,
  QueryFailure,
} from '../src/components/organizations/page-state';
import { IdentityClientError } from '../src/lib/identity-client';

test('shared states use status and alert semantics, with owned actions and safe copy', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const retry = vi.fn();
  await act(async () =>
    root.render(
      createElement(
        'main',
        null,
        createElement(LoadingState, { message: 'Loading matters' }),
        createElement(EmptyState, {
          title: 'No matters',
          description: 'Create a matter to get started.',
          action: createElement('a', { href: '/matters/new' }, 'Create matter'),
        }),
        createElement(ErrorState, {
          message: 'Unable to load matters.',
          onRetry: retry,
        }),
        createElement(NoAccessState, {}),
        createElement(PageHeader, { title: 'Matters' }),
      ),
    ),
  );

  expect(host.querySelectorAll('main')).toHaveLength(1);
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    'Loading matters',
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'Unable to load matters.',
  );
  const retryButton = host.querySelector('[role="alert"] button');
  expect(retryButton).not.toBeNull();
  await act(async () =>
    retryButton?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  expect(retry).toHaveBeenCalledTimes(1);
  expect(host.querySelector('a[href="/matters/new"]')?.textContent).toBe(
    'Create matter',
  );
  expect(host.textContent).toContain('No matters');
  expect(host.textContent).toContain('You do not have access to this page.');
  expect(host.querySelectorAll('h1')).toHaveLength(1);
  expect(host.querySelector('h1')?.textContent).toBe('Matters');
  await act(async () => root.unmount());
  host.remove();
});

test('query failures show safe copy and never render or log exception details', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const secret = 'Private dependency detail';
  const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () =>
    root.render(
      createElement(QueryFailure, {
        error: new IdentityClientError(secret, 403),
      }),
    ),
  );

  expect(host.textContent).not.toContain(secret);
  expect(host.textContent).toContain(
    'You do not have access to organizations. Ask the owner or an admin for access.',
  );
  expect(logger).not.toHaveBeenCalledWith(expect.stringContaining(secret));
  logger.mockRestore();
  await act(async () => root.unmount());
  host.remove();
});

test('identity action failure copy does not claim a non-save action preserved a draft', () => {
  expect(
    identityMessage(new IdentityClientError('SERVICE_UNAVAILABLE', 503)),
  ).toBe('Service temporarily unavailable. Please try again.');
  expect(identityMessage(new IdentityClientError('INTERNAL_ERROR', 500))).toBe(
    'We could not complete this. Try again.',
  );
});

test('shared states use flex gaps on the design spacing grid', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        'div',
        null,
        createElement(LoadingState, {}),
        createElement(EmptyState, {
          title: 'Empty',
          description: 'Nothing here.',
        }),
        createElement(ErrorState, {}),
        createElement(NoAccessState, {}),
      ),
    ),
  );

  const states = host.querySelectorAll('section');
  expect(states).toHaveLength(4);
  for (const state of states) {
    expect(state.className).toContain('flex');
    expect(state.className).toContain('flex-col');
    expect(state.className).toContain('gap-2');
    expect(state.className).not.toMatch(/space-y-/);
  }
  await act(async () => root.unmount());
});

test('page heading uses the DS2 serif heading treatment without retired tokens', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () =>
    root.render(createElement(PageHeader, { title: 'Matters' })),
  );

  const heading = host.querySelector('h1');
  expect(heading?.className).toContain('font-serif');
  expect(heading?.className).toContain('text-[32px]');
  expect(heading?.className).toContain('font-normal');
  expect(heading?.className).not.toContain('--font-size-heading');
  await act(async () => root.unmount());
});
