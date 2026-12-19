import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  DenySummary,
  LegalHoldListResponse,
  ProjectMemberSummary,
  ProjectPage,
  ProjectSummary,
} from '@lexon/contracts';
import type { MattersApi, ProjectDetail } from '../src/lib/matters-api';
import { ChatClientError } from '../src/lib/chat-errors';
import { MattersPage } from '../src/components/matters/matters-page';
import { MatterPage } from '../src/components/matters/matter-page';
import { render, settle, settleUntil } from './render';

const lifecycle = vi.hoisted(() => ({
  legalHolds: vi.fn(async (): Promise<LegalHoldListResponse> => ({
    items: [],
  })),
  setLegalHold: vi.fn(async () => undefined),
  liftLegalHold: vi.fn(async () => undefined),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: lifecycle }));
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/matters',
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const scope = { orgId: 'org-1', userId: 'owner-1' };

const owned: ProjectSummary = {
  version: 1,
  id: '00000000-0000-4000-8000-000000000101',
  name: 'Prasetyo acquisition',
  matterNumber: 'M-2026-014',
  practiceArea: 'Mergers & acquisitions',
  owner: {
    userId: '00000000-0000-4000-8000-000000000001',
    name: 'Amara Wijaya',
  },
  myRole: 'owner',
  memberCount: 2,
  chatCount: 2,
  lastActivityAt: '2026-11-20T09:00:00.000Z',
  createdAt: '2026-11-01T09:00:00.000Z',
};
const shared: ProjectSummary = {
  version: 1,
  id: '00000000-0000-4000-8000-000000000102',
  name: 'Merdeka financing',
  matterNumber: null,
  practiceArea: null,
  owner: {
    userId: '00000000-0000-4000-8000-000000000002',
    name: 'Dimas Prasetyo',
  },
  myRole: 'viewer',
  memberCount: 3,
  chatCount: 5,
  lastActivityAt: '2026-11-18T09:00:00.000Z',
  createdAt: '2026-11-02T09:00:00.000Z',
};
const detail: ProjectDetail = {
  ...owned,
  instructions: 'Prefer Indonesian law.',
};
const member = (over: Partial<ProjectMemberSummary>): ProjectMemberSummary => ({
  version: 1,
  memberId: '00000000-0000-4000-8000-000000000301',
  userId: '00000000-0000-4000-8000-000000000301',
  name: 'Budi Santoso',
  email: 'budi@lexon.id',
  role: 'editor',
  createdAt: '2026-11-01T09:00:00.000Z',
  ...over,
});
const denied: DenySummary = {
  version: 1,
  userId: '00000000-0000-4000-8000-000000000302',
  name: 'Kirana Puspita',
  email: 'kirana@lexon.id',
  setByUserId: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-11-10T09:00:00.000Z',
};

const page = (items: ProjectSummary[]): ProjectPage => ({
  items,
  pageInfo: { nextCursor: null },
});

function tree(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(['identity'], {
    user: { id: scope.userId },
    organization: { id: scope.orgId, role: 'owner', kind: 'team' },
  });
  client.setQueryData(['active-organization'], { id: scope.orgId });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const api = (over: Partial<MattersApi>): MattersApi =>
  ({
    list: vi.fn(async () => page([])),
    detail: vi.fn(async () => detail),
    listChats: vi.fn(async () => []),
    listMembers: vi.fn(async () => [member({})]),
    listDenies: vi.fn(async () => []),
    ...over,
  }) as unknown as MattersApi;

const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  );

it('Matters: list renders matter, number, practice area, owner, role, chats and activity columns', async () => {
  const client = api({ list: vi.fn(async () => page([owned, shared])) });
  const view = await render(
    tree(<MattersPage client={client} scope={scope} />),
  );
  await settle();
  const text = view.container.textContent!;
  expect(text).toContain('Matters');
  expect(text).toContain('Prasetyo acquisition');
  expect(text).toContain('M-2026-014');
  expect(text).toContain('Mergers & acquisitions');
  expect(text).toContain('Amara Wijaya');
  expect(text).toContain('Merdeka financing');
  expect(text).toContain('Dimas Prasetyo');
  expect(text).toContain('Owner');
  expect(text).toContain('Viewer');
  expect(button(view.container, 'New matter')).toBeDefined();
  await view.unmount();
});

it('Matters: filter tabs render; the shared filter reaches the API', async () => {
  const list = vi.fn(async () => page([owned]));
  nav.search = 'filter=shared';
  const view = await render(
    tree(<MattersPage client={api({ list })} scope={scope} />),
  );
  await settle();
  expect(view.container.textContent).toContain('All');
  expect(view.container.textContent).toContain('Owned by me');
  expect(view.container.textContent).toContain('Shared with me');
  expect(view.container.textContent).not.toContain('Sort');
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ filter: 'shared' }),
    expect.anything(),
  );
  nav.search = '';
  await view.unmount();
});

it('Matters: empty state names the New matter action and opens the create dialog', async () => {
  const view = await render(
    tree(<MattersPage client={api({})} scope={scope} />),
  );
  await settle();
  expect(view.container.textContent).toContain('No matters yet');
  await act(async () => button(view.container, 'New matter')!.click());
  await settle();
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('New matter');
  expect(dialog.textContent).toContain('Client/matter number');
  expect(dialog.textContent).toContain('Practice area');
  await view.unmount();
});

it('Matter page: owner sees the composer and editor controls; instructions render', async () => {
  const client = api({
    listChats: vi.fn(async () => [
      {
        id: '00000000-0000-4000-8000-000000000201',
        title: 'Draft SPA review',
        ownerUserId: '00000000-0000-4000-8000-0000000000aa',
        ownerName: 'Amara Wijaya',
        updatedAt: '2026-11-19T09:00:00.000Z',
      },
    ]),
  });
  const view = await render(
    tree(<MatterPage client={client} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Draft SPA review'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Prasetyo acquisition');
  expect(text).toContain('M-2026-014');
  expect(text).toContain('Chats');
  expect(text).toContain('Draft SPA review');
  expect(text).toContain('Instructions');
  expect(text).toContain('Prefer Indonesian law.');
  expect(view.container.querySelector('textarea')).not.toBeNull();
  expect(button(view.container, 'Members')).toBeDefined();
  await view.unmount();
});

it('Matter page: a 404 detail renders the not-found state, not a retry', async () => {
  const client = api({
    detail: vi.fn(async () => {
      throw new ChatClientError('CHAT_NOT_FOUND', 404);
    }),
  });
  const view = await render(
    tree(<MatterPage client={client} scope={scope} projectId={owned.id} />),
  );
  await settle();
  const text = view.container.textContent!;
  expect(text).toContain('does not exist');
  expect(view.container.querySelector('button')).toBeNull();
  await view.unmount();
});

it('Matter page: a viewer sees the matter read-only and cannot compose', async () => {
  const client = api({
    detail: vi.fn(async () => ({ ...shared, instructions: null })),
  });
  const view = await render(
    tree(<MatterPage client={client} scope={scope} projectId={shared.id} />),
  );
  await settle();
  const text = view.container.textContent!;
  expect(text).toContain('Viewer');
  // r19 notice copy: the upload-documents clause is part of the viewer
  // notice — upload and chat are both edit-side capabilities.
  expect(text).toContain(
    'Ask the owner for edit access to upload documents or start chats.',
  );
  expect(view.container.querySelector('textarea')).toBeNull();
  expect(button(view.container, 'Members')).toBeUndefined();
  await view.unmount();
});

it('Matter page: members dialog lists members with role controls and a restricted member state', async () => {
  const client = api({
    listMembers: vi.fn(async () => [member({})]),
    listDenies: vi.fn(async () => [denied]),
  });
  const view = await render(
    tree(<MatterPage client={client} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(() => button(view.container, 'Members') !== undefined);
  await act(async () => button(view.container, 'Members')!.click());
  await settleUntil(() =>
    document.body
      .querySelector('[role="dialog"]')!
      .textContent!.includes('Amara Wijaya'),
  );
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('Amara Wijaya');
  expect(dialog.textContent).toContain('Budi Santoso');
  expect(dialog.textContent).toContain('Kirana Puspita');
  expect(dialog.textContent).toContain(
    'Access restricted by your organization',
  );
  await view.unmount();
});

it('Matter page: Add stays enabled while the input is empty; an empty submit errors and keeps focus', async () => {
  const addMember = vi.fn(async () => member({}));
  const client = api({
    listMembers: vi.fn(async () => [member({})]),
    addMember,
  });
  const view = await render(
    tree(<MatterPage client={client} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(() => button(view.container, 'Members') !== undefined);
  await act(async () => button(view.container, 'Members')!.click());
  await settleUntil(() =>
    document.body
      .querySelector('[role="dialog"]')!
      .textContent!.includes('Amara Wijaya'),
  );
  try {
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const submit = button(dialog as HTMLElement, 'Add')!;
    const input = dialog.querySelector<HTMLInputElement>(
      'input[placeholder="Add people by name or email"]',
    )!;
    // r18 / pre-F6 convention: the action disables only while pending.
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    expect(dialog.textContent).toContain('Pick someone to add to this matter.');
    expect(document.activeElement).toBe(input);
    expect(addMember).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }
});

it('Matter page: a matter owner can set a project legal hold with the approved copy and payload', async () => {
  lifecycle.legalHolds.mockClear();
  lifecycle.setLegalHold.mockClear();
  const view = await render(
    tree(<MatterPage client={api({})} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(
    () =>
      view.container.querySelector('button[aria-label="Matter actions"]') !==
      null,
  );
  expect(lifecycle.legalHolds).toHaveBeenCalledWith(scope.orgId, {
    projectId: owned.id,
  });
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Matter actions"]')!
      .click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent === 'Set legal hold')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(
    () =>
      document.body.textContent?.includes('Set legal hold on this matter?') ===
      true,
  );
  expect(document.body.textContent).toContain(
    'The matter and every document in it cannot be deleted manually or by retention while the hold is active.',
  );
  expect(document.body.textContent).toContain(
    'Matter owners and organization owners/admins can lift it.',
  );
  const note = document.body.querySelector(
    'textarea[aria-label="Basis note (optional, visible in product)"]',
  ) as HTMLTextAreaElement | null;
  expect(note, 'basis note textarea').toBeTruthy();
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!.call(note!, 'Court preservation request');
  note!.dispatchEvent(new Event('input', { bubbles: true }));
  await act(async () =>
    [...document.body.querySelectorAll('button')]
      .find((item) => item.textContent?.trim() === 'Set hold')!
      .click(),
  );
  await settleUntil(() => lifecycle.setLegalHold.mock.calls.length === 1);
  expect(lifecycle.setLegalHold).toHaveBeenCalledWith(scope.orgId, {
    resourceType: 'project',
    resourceId: owned.id,
    basisNote: 'Court preservation request',
  });
  await view.unmount();
});

it('Matters list: delete consent enumerates chats, documents, folders, versions, and legal-hold blocking', async () => {
  const client = api({ list: vi.fn(async () => page([owned])) });
  const view = await render(
    tree(<MattersPage client={client} scope={scope} />),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Prasetyo acquisition'),
  );
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Actions for Prasetyo acquisition"]',
      )!
      .click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent === 'Delete matter')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(
    () => document.body.querySelector('[role="alertdialog"]') !== null,
  );
  const alert = document.body.querySelector('[role="alertdialog"]')!;
  expect(alert.textContent).toContain('2 chats');
  expect(alert.textContent).toContain(
    'Every document, folder, and document version in the matter will also be permanently deleted.',
  );
  expect(alert.textContent).toContain(
    'Deletion is blocked while a legal hold is active on the matter or any of its documents.',
  );
  await view.unmount();
});

it('Matter page: delete confirm names the chat count', async () => {
  const view = await render(
    tree(<MatterPage client={api({})} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(
    () =>
      view.container.querySelector('button[aria-label="Matter actions"]') !==
      null,
  );
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Matter actions"]')!
      .click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((i) => i.textContent === 'Delete matter')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settle();
  const alert = document.body.querySelector('[role="alertdialog"]')!;
  expect(alert.textContent).toContain('Prasetyo acquisition');
  expect(alert.textContent).toContain('2 chats');
  expect(alert.textContent).toContain(
    'Every document, folder, and document version in the matter will also be permanently deleted.',
  );
  expect(alert.textContent).toContain(
    'Deletion is blocked while a legal hold is active on the matter or any of its documents.',
  );
  const client = api({
    remove: vi.fn(async () => undefined),
  });
  await view.unmount();
  const removing = await render(
    tree(<MatterPage client={client} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(
    () =>
      removing.container.querySelector(
        'button[aria-label="Matter actions"]',
      ) !== null,
  );
  await act(async () =>
    removing.container
      .querySelector<HTMLButtonElement>('button[aria-label="Matter actions"]')!
      .click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((i) => i.textContent === 'Delete matter')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('button')]
      .find((i) => i.textContent?.trim() === 'Delete matter')!
      .click(),
  );
  await settleUntil(() => vi.mocked(client.remove).mock.calls.length === 1);
  expect(client.remove).toHaveBeenCalledWith(owned.id, { chatCount: 2 });
  await removing.unmount();
});

it('Matter page: delete consent states when a legal hold is active', async () => {
  lifecycle.legalHolds.mockImplementation(async () => ({
    items: [
      {
        id: '00000000-0000-4000-8000-000000000501',
        resourceType: 'project',
        resourceId: owned.id,
        setByUserId: owned.owner.userId,
        basisNote: null,
        setAt: '2026-11-19T09:00:00.000Z',
      },
    ],
  }));
  const view = await render(
    tree(<MatterPage client={api({})} scope={scope} projectId={owned.id} />),
  );
  await settleUntil(
    () =>
      view.container.querySelector('button[aria-label="Matter actions"]') !==
      null,
  );
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Matter actions"]')!
      .click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((i) => i.textContent === 'Delete matter')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(
    () => document.body.querySelector('[role="alertdialog"]') !== null,
  );
  expect(
    document.body.querySelector('[role="alertdialog"]')!.textContent,
  ).toContain(
    'A legal hold is active on this matter or one of its documents. Lift the hold before deleting it.',
  );
  await view.unmount();
  lifecycle.legalHolds.mockImplementation(async () => ({ items: [] }));
});

// F9 task 6 — the matter page wires the memory card into the right rail
// before Instructions; the memory client is injectable like the other
// clients so the integration is exercised against a double.
it('Matter page: the memory card renders in the rail before Instructions', async () => {
  const memoryClient = {
    matterState: vi.fn(async () => ({
      enabled: true,
      items: [
        {
          id: '00000000-0000-4000-8000-000000000401',
          scope: 'project' as const,
          projectId: owned.id,
          content:
            'Exposure analysis must separate liability, evidence, and recovery.',
          source: 'manual' as const,
          sourceChatId: null,
          createdAt: '2026-11-10T04:00:00.000Z',
          updatedAt: '2026-11-13T04:00:00.000Z',
        },
      ],
      count: 1,
      limit: 100,
      canEdit: true,
    })),
  };
  const view = await render(
    tree(
      <MatterPage
        client={api({})}
        scope={scope}
        projectId={owned.id}
        memoryClient={memoryClient as never}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Memory');
  expect(text).toContain('1 / 100');
  expect(text).toContain('Use matter memory');
  // The card sits before Instructions in the rail (r23 matterMemoryPage).
  expect(text.indexOf('Use matter memory')).toBeLessThan(
    text.indexOf('Instructions'),
  );
  await view.unmount();
});
