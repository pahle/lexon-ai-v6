import { createElement } from 'react';
import { expect, test, vi } from 'vitest';
import { tenantKey } from '../src/lib/tenant-queries';
import { presentError } from '../src/lib/errors/present-error';
import { PageTitle } from '../src/components/ui/page-title';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoAccessState,
  NoResultsState,
  resolveListState,
} from '../src/components/states';
import { render } from './render';

test('tenantKey is tenant, organization, domain, user, then the rest', () => {
  expect(
    tenantKey({ orgId: 'org-1', userId: 'user-1' }, 'documents', 'list', 2),
  ).toEqual(['tenant', 'org-1', 'documents', 'user-1', 'list', 2]);
});

test('resolveListState implements the list grammar truth table', () => {
  expect(
    resolveListState({
      isPending: true,
      isError: true,
      itemCount: 0,
      filtered: false,
    }),
  ).toBe('error');
  expect(
    resolveListState({
      isPending: false,
      isError: true,
      itemCount: 3,
      filtered: false,
    }),
  ).toBe('error');
  expect(
    resolveListState({
      isPending: true,
      isError: false,
      itemCount: 0,
      filtered: false,
    }),
  ).toBe('loading');
  expect(
    resolveListState({
      isPending: false,
      isError: false,
      itemCount: 0,
      filtered: true,
    }),
  ).toBe('no-results');
  expect(
    resolveListState({
      isPending: false,
      isError: false,
      itemCount: 0,
      filtered: false,
    }),
  ).toBe('empty');
  expect(
    resolveListState({
      isPending: false,
      isError: false,
      itemCount: 2,
      filtered: true,
    }),
  ).toBe('ready');
});

test('PageTitle renders an h1 with its variant and recipe classes', async () => {
  const view = await render(
    createElement(PageTitle, { variant: 'record' }, 'Matter title'),
  );
  const title = view.container.querySelector('h1');
  expect(title?.dataset.variant).toBe('record');
  expect(title?.className).toContain('font-serif');
  expect(title?.className).toContain('text-[26px]');
  expect(title?.className).toContain('md:text-[30px]');
  await view.unmount();
});

test('presentError never echoes exception details', () => {
  const secret = 'SELECT * FROM auth.user';
  const presented = presentError({
    error: new Error(secret),
    context: 'page',
    area: 'documents',
    subject: 'documents',
  });
  expect(presented.body).toBe('We could not load documents. Try again.');
  expect(JSON.stringify(presented)).not.toContain(secret);
});

test('states kit exports render their smoke states', async () => {
  const reset = vi.fn();
  const retry = vi.fn();
  const view = await render(
    createElement(
      'div',
      null,
      createElement(LoadingState, {
        label: 'Loading documents',
        layout: 'list',
        rows: 2,
      }),
      createElement(EmptyState, {
        title: 'No documents',
        description: 'Upload a document to begin.',
        layout: 'list',
      }),
      createElement(NoResultsState, {
        thing: 'documents',
        query: 'kontrak',
        onReset: reset,
      }),
      createElement(ErrorState, {
        thing: 'documents',
        onRetry: retry,
      }),
      createElement(NoAccessState, { layout: 'inline' }),
    ),
  );

  expect(view.container.querySelector('[role="status"]')).not.toBeNull();
  expect(view.container.textContent).toContain('No documents');
  expect(view.container.textContent).toContain('No documents match “kontrak”');
  expect(view.container.textContent).toContain('We could not load documents.');
  expect(view.container.textContent).toContain(
    'You do not have access to this page.',
  );
  await view.unmount();
});

test('route NoAccessState renders an h1 with the safe title', async () => {
  const view = await render(createElement(NoAccessState, { layout: 'route' }));
  const title = view.container.querySelector('h1');
  expect(title?.textContent).toBe('No access');
  expect(view.container.textContent).toContain(
    'You do not have access to this page.',
  );
  await view.unmount();
});
