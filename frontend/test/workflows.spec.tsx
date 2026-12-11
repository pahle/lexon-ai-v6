import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkflowDetail, WorkflowSummary } from '@lexon/contracts';
import type { WorkflowsApi } from '../src/lib/workflows-api';
import { WorkflowsPage } from '../src/components/workflows/workflows-page';
import { WorkflowDetailPage } from '../src/components/workflows/workflow-detail-page';
import { render, settle, settleUntil } from './render';

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/workflows',
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({ id: builtIn.id }),
}));

const scope = { orgId: 'org-1', userId: 'owner-1', orgKind: 'team' as const };
const now = '2026-12-11T10:00:00.000Z';

const base: WorkflowSummary = {
  id: '00000000-0000-4000-8000-000000000201',
  slug: 'pkwt-review',
  scope: 'organization',
  visibility: 'organization',
  title: 'PKWT Review — firm positions',
  description: 'Employment clause review.',
  practiceArea: 'employment',
  jurisdictions: ['Indonesia'],
  language: 'English',
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  updatedAt: now,
};
const builtIn: WorkflowSummary = {
  ...base,
  id: '00000000-0000-4000-8000-000000000202',
  scope: 'built_in',
  visibility: 'organization',
  title: 'NDA review — mutual',
  role: 'viewer',
  canEdit: false,
  canDelete: false,
  canManageShares: false,
};
const detailOf = (w: WorkflowSummary): WorkflowDetail => ({
  ...w,
  instructions: '# Steps\n\nReview the agreement against positions.',
  createdAt: now,
});

const page = (items: WorkflowSummary[]) => ({ items, nextCursor: null });

function tree(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const api = (over: Partial<WorkflowsApi>): WorkflowsApi =>
  ({
    list: vi.fn(async () => page([])),
    create: vi.fn(async () => detailOf(base)),
    read: vi.fn(async () => detailOf(base)),
    update: vi.fn(async () => detailOf(base)),
    remove: vi.fn(async () => undefined),
    duplicate: vi.fn(async () => detailOf(base)),
    listShares: vi.fn(async () => ({ visibility: 'private', shares: [] })),
    putShares: vi.fn(async () => ({ visibility: 'private', shares: [] })),
    ...over,
  }) as unknown as WorkflowsApi;

const mattersApiStub = {
  searchMembers: vi.fn(async () => []),
} as never;

const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  );

it('Workflows catalog: renders title, description, tabs, rows, and scope badges', async () => {
  const view = await render(
    tree(
      <WorkflowsPage
        client={api({ list: vi.fn(async () => page([base, builtIn])) })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('PKWT Review'));
  const text = view.container.textContent!;
  expect(text).toContain('Workflows');
  expect(text).toContain('Reusable AI procedures for recurring legal work');
  expect(text).toContain('Built-in');
  expect(text).toContain('Organization');
  expect(text).toContain('Personal');
  expect(text).toContain('PKWT Review — firm positions');
  expect(text).toContain('NDA review — mutual');
  expect(text).toContain('Employment clause review.');
  expect(button(view.container, 'New workflow')).toBeDefined();
  await view.unmount();
});

it('Workflows catalog: scope tab selection reaches the API', async () => {
  const list = vi.fn(async () => page([base]));
  nav.search = 'scope=personal';
  const view = await render(
    tree(<WorkflowsPage client={api({ list })} scope={scope} />),
  );
  await settle();
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ scope: 'personal' }),
    expect.anything(),
  );
  nav.search = '';
  await view.unmount();
});

it('Workflows catalog: a scoped tab with no rows shows the empty copy, not no-results', async () => {
  nav.search = 'scope=personal';
  const view = await render(
    tree(<WorkflowsPage client={api({})} scope={scope} />),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('No workflows here yet'),
  );
  expect(view.container.textContent).not.toContain(
    'No workflows match these filters',
  );
  nav.search = '';
  await view.unmount();
});

it('Workflows catalog: empty state copy and New workflow dialog with scope pills', async () => {
  const view = await render(
    tree(<WorkflowsPage client={api({})} scope={scope} />),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('No workflows here yet'),
  );
  expect(view.container.textContent).toContain(
    'Duplicate a built-in workflow or create your own',
  );
  await act(async () => button(view.container, 'New workflow')!.click());
  await settle();
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('New workflow');
  expect(dialog.textContent).toContain('Personal');
  expect(dialog.textContent).toContain('Organization');
  expect(dialog.textContent).toContain('Instructions');
  await view.unmount();
});

it('Workflows detail: built-in workflow is read-only with run and duplicate actions', async () => {
  const client = api({ read: vi.fn(async () => detailOf(builtIn)) });
  const view = await render(
    tree(
      <WorkflowDetailPage
        client={client}
        mattersClient={mattersApiStub}
        scope={scope}
        workflowId={builtIn.id}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('NDA review'));
  const text = view.container.textContent!;
  expect(text).toContain('Built-in');
  expect(text).toContain('read-only');
  expect(text).toContain('Review the agreement against positions.');
  expect(button(view.container, 'Run in chat')).toBeDefined();
  expect(button(view.container, 'Duplicate')).toBeDefined();
  expect(button(view.container, 'Save')).toBeUndefined();
  expect(view.container.querySelector('textarea')).toBeNull();
  await view.unmount();
});

it('Workflows detail: owner sees the editor with inputs, counter, save, and share', async () => {
  const client = api({ read: vi.fn(async () => detailOf(base)) });
  const view = await render(
    tree(
      <WorkflowDetailPage
        client={client}
        mattersClient={mattersApiStub}
        scope={scope}
        workflowId={base.id}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  const text = view.container.textContent!;
  expect(button(view.container, 'Save')).toBeDefined();
  expect(button(view.container, 'Run in chat')).toBeDefined();
  expect(button(view.container, 'Share')).toBeDefined();
  expect(button(view.container, 'Delete')).toBeDefined();
  expect(text).toContain('16,000');
  const textarea = view.container.querySelector('textarea')!;
  expect(textarea.value).toContain('Review the agreement');
  await view.unmount();
});

it('Workflows detail: run in chat navigates with the workflow id', async () => {
  nav.push.mockClear();
  const client = api({ read: vi.fn(async () => detailOf(base)) });
  const view = await render(
    tree(
      <WorkflowDetailPage
        client={client}
        mattersClient={mattersApiStub}
        scope={scope}
        workflowId={base.id}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Run in chat')!.click());
  await settle();
  expect(nav.push).toHaveBeenCalledWith(`/chat/new?workflowId=${base.id}`);
  await view.unmount();
});
