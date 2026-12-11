import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { QuickActionsPills } from '../src/components/chat/quick-actions-pills.js';
import { QuickActionsManageDialog } from '../src/components/chat/quick-actions-manage.js';
import { render, settle, settleUntil } from './render';

const listSpy = vi.hoisted(() => vi.fn());
const createSpy = vi.hoisted(() => vi.fn());
const updateSpy = vi.hoisted(() => vi.fn());
const removeSpy = vi.hoisted(() => vi.fn());
const resetSpy = vi.hoisted(() => vi.fn());
const wfListSpy = vi.hoisted(() => vi.fn());
const wfReadSpy = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/quick-actions-api.js', () => ({
  createQuickActionsClient: () => ({
    list: listSpy,
    create: createSpy,
    update: updateSpy,
    remove: removeSpy,
    reset: resetSpy,
  }),
}));
vi.mock('../src/lib/workflows-api.js', () => ({
  createWorkflowsClient: () => ({ list: wfListSpy, read: wfReadSpy }),
}));

const workflowId = '44444444-4444-4444-8444-444444444444';
const summarize = {
  id: '55555555-5555-4555-8555-555555555551',
  workflowId,
  workflowTitle: 'Regulatory Summary',
  name: 'Summarize a regulation',
  prompt: 'Summarize [regulation] in plain language.',
  requiresDocument: false,
  enabled: true,
  sortOrder: 0,
  isDefault: true,
};
const review = {
  ...summarize,
  id: '55555555-5555-4555-8555-555555555552',
  workflowTitle: 'Contract Risk Review',
  name: 'Review a contract',
  prompt: null,
  requiresDocument: true,
  sortOrder: 1,
};

function wrapped(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}

function pillsProps(over: Record<string, unknown> = {}) {
  return {
    textareaRef: { current: null },
    value: '',
    onValueChange: vi.fn(),
    onAttachWorkflow: vi.fn(),
    onManage: vi.fn(),
    ...over,
  } as const;
}

beforeEach(() => {
  for (const spy of [
    listSpy,
    createSpy,
    updateSpy,
    removeSpy,
    resetSpy,
    wfListSpy,
    wfReadSpy,
  ])
    spy.mockReset();
  listSpy.mockResolvedValue({ items: [review, summarize], customized: false });
});

it('renders enabled pills in sort order with Runs-tooltips and the customize control', async () => {
  const view = await render(wrapped(<QuickActionsPills {...pillsProps()} />));
  await settleUntil(
    () => view.container.querySelector('[data-qa-row]') !== null,
  );
  const row = view.container.querySelector('[data-qa-row]')!;
  expect(row.getAttribute('aria-label')).toBe('Quick actions');
  const pills = row.querySelectorAll('[data-qa-pill]');
  expect(pills).toHaveLength(2);
  // sortOrder 0 first regardless of payload order.
  expect(pills[0]?.textContent).toBe('Summarize a regulation');
  expect(pills[1]?.textContent).toBe('Review a contract');
  expect(pills[0]?.getAttribute('title')).toBe('Runs Regulatory Summary');
  expect(row.querySelector('[data-qa-customize]')?.textContent).toContain(
    'Customize',
  );
});

it('stays empty while the list fails — quick actions never block new chat', async () => {
  listSpy.mockRejectedValue(new Error('server error'));
  const view = await render(wrapped(<QuickActionsPills {...pillsProps()} />));
  await settle();
  await settle();
  expect(view.container.querySelector('[data-qa-row]')).toBeNull();
});

it('clicking a pill hydrates the workflow, attaches the chip, and inserts the prompt', async () => {
  wfReadSpy.mockResolvedValue({
    id: workflowId,
    title: 'Regulatory Summary',
    scope: 'built_in',
    slug: 'regulatory-summary',
  });
  const onAttachWorkflow = vi.fn();
  const onValueChange = vi.fn();
  const view = await render(
    wrapped(
      <QuickActionsPills
        {...pillsProps({ onAttachWorkflow, onValueChange })}
      />,
    ),
  );
  await settleUntil(
    () => view.container.querySelector('[data-qa-pill]') !== null,
  );
  const pill = view.container.querySelector<HTMLElement>('[data-qa-pill]')!;
  await act(async () => pill.click());
  await settleUntil(() => onAttachWorkflow.mock.calls.length > 0);
  expect(onAttachWorkflow).toHaveBeenCalledWith({
    id: workflowId,
    title: 'Regulatory Summary',
    scope: 'built_in',
    slug: 'regulatory-summary',
  });
  expect(onValueChange).toHaveBeenCalledWith(
    'Summarize [regulation] in plain language.',
  );
});

it('a mid-click hydration failure skips the chip but still inserts the prompt', async () => {
  wfReadSpy.mockRejectedValue(new Error('revoked'));
  const onAttachWorkflow = vi.fn();
  const onValueChange = vi.fn();
  const view = await render(
    wrapped(
      <QuickActionsPills
        {...pillsProps({ onAttachWorkflow, onValueChange })}
      />,
    ),
  );
  await settleUntil(
    () => view.container.querySelector('[data-qa-pill]') !== null,
  );
  const pill = view.container.querySelector<HTMLElement>('[data-qa-pill]')!;
  await act(async () => pill.click());
  await settle();
  expect(onAttachWorkflow).not.toHaveBeenCalled();
  expect(onValueChange).toHaveBeenCalled();
});

it('the manage dialog renders rows with switches, edit and delete affordances, and footer actions', async () => {
  listSpy.mockResolvedValue({ items: [summarize, review], customized: true });
  wfListSpy.mockResolvedValue({ items: [], nextCursor: null });
  const view = await render(
    wrapped(<QuickActionsManageDialog open onOpenChange={() => undefined} />),
  );
  await settleUntil(
    () => document.querySelector('[data-qa-manage-row]') !== null,
  );
  expect(document.body.textContent).toContain('Customize quick actions');
  const rows = document.querySelectorAll('[data-qa-manage-row]');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('Runs Regulatory Summary');
  const toggle = document.querySelector<HTMLElement>(
    '[role="switch"][aria-checked]',
  )!;
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(document.body.textContent).toContain('New quick action');
  expect(document.body.textContent).toContain('Reset to defaults');
  expect(document.body.textContent).toContain('Done');
});
