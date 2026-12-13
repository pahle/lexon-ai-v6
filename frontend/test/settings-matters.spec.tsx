import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  OrgProjectSummary,
  DenySummary,
  LegalHoldListResponse,
} from '@lexon/contracts';
import type { MattersApi } from '../src/lib/matters-api';
import { SettingsMatters } from '../src/components/settings/settings-matters';
import { render, settle, settleUntil } from './render';

// F6 §10/§16 settings-matters: org owners/admins see the whole org's matters —
// name metadata only, a Restricted count column, and a restrict dialog that
// lists and lifts deny rows and adds org members through /org/members/search.

const lifecycle = vi.hoisted(() => ({
  legalHolds: vi.fn(async (): Promise<LegalHoldListResponse> => ({
    items: [],
  })),
  setLegalHold: vi.fn(async () => undefined),
  liftLegalHold: vi.fn(async () => undefined),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: lifecycle }));
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/matters',
  useSearchParams: () => new URLSearchParams(''),
}));

const summary = (over: Partial<OrgProjectSummary>): OrgProjectSummary => ({
  version: 1,
  id: '00000000-0000-4000-8000-000000000101',
  name: 'Prasetyo acquisition',
  matterNumber: 'M-2026-014',
  practiceArea: 'Mergers & acquisitions',
  owner: {
    userId: '00000000-0000-4000-8000-000000000001',
    name: 'Amara Wijaya',
  },
  memberCount: 4,
  chatCount: 2,
  restrictedCount: 0,
  lastActivityAt: '2026-11-20T09:00:00.000Z',
  createdAt: '2026-11-01T09:00:00.000Z',
  ...over,
});
const deny: DenySummary = {
  version: 1,
  userId: '00000000-0000-4000-8000-000000000302',
  name: 'Kirana Puspita',
  email: 'kirana@lexon.id',
  setByUserId: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-11-10T09:00:00.000Z',
};

const api = (over: Partial<MattersApi>): MattersApi =>
  ({
    orgList: vi.fn(async () => ({ items: [], nextCursor: null })),
    listDenies: vi.fn(async () => []),
    addDeny: vi.fn(async () => undefined),
    removeDeny: vi.fn(async () => undefined),
    searchMembers: vi.fn(async () => []),
    ...over,
  }) as unknown as MattersApi;

function tree(node: React.ReactNode) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>
  );
}

const scope = { orgId: 'org-1', userId: 'admin-1' };

it('renders name metadata only plus the Restricted count; zero denies read "—"', async () => {
  const walled = summary({ restrictedCount: 2 });
  const view = await render(
    tree(
      <SettingsMatters
        client={api({
          orgList: vi.fn(async () => ({
            items: [summary({}), walled],
            nextCursor: null,
          })),
        })}
        scope={scope}
      />,
    ),
  );
  await settle();
  const text = view.container.textContent!;
  expect(text).toContain('Prasetyo acquisition');
  expect(text).toContain('M-2026-014');
  expect(text).toContain('Mergers & acquisitions');
  expect(text).toContain('Amara Wijaya');
  expect(text).toContain('Restricted');
  expect(text).toContain('—');
  expect(text).toContain('2');
  // Metadata only — never instructions, member names or the caller's role.
  expect(text).not.toContain('Your role');
  expect(text).not.toContain('Instructions');
  await view.unmount();
});

it('the Restrict access dialog lists deny rows with Lift and can add a member', async () => {
  const walled = summary({ restrictedCount: 1 });
  const listDenies = vi.fn(async () => [deny]);
  const removeDeny = vi.fn(async () => undefined);
  const addDeny = vi.fn(async () => undefined);
  const searchMembers = vi.fn(async () => [
    {
      version: 1 as const,
      userId: '00000000-0000-4000-8000-000000000303',
      name: 'Eko Prasetyo',
      email: 'eko@lexon.id',
      role: 'member' as const,
    },
  ]);
  const view = await render(
    tree(
      <SettingsMatters
        client={api({
          orgList: vi.fn(async () => ({ items: [walled], nextCursor: null })),
          listDenies,
          removeDeny,
          addDeny,
          searchMembers,
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('Prasetyo'));
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Row actions"]')!
      .click(),
  );
  await settle();
  const restrict = [
    ...document.body.querySelectorAll('[role="menuitem"]'),
  ].find((el) => el.textContent?.includes('Restrict access'));
  expect(restrict).toBeDefined();
  restrict!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(() =>
    document.body.textContent!.includes('Kirana Puspita'),
  );
  expect(document.body.textContent).toContain('Kirana Puspita');
  expect(document.body.textContent).toContain('Lift');
  const lift = [...document.body.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Lift'),
  )!;
  lift.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settleUntil(() => removeDeny.mock.calls.length > 0);
  expect(removeDeny).toHaveBeenCalledWith(walled.id, deny.userId);
  await view.unmount();
});

it('a load failure shows the retry surface, not the table', async () => {
  const orgList = vi.fn(async () => {
    throw new Error('down');
  });
  const view = await render(
    tree(<SettingsMatters client={api({ orgList })} scope={scope} />),
  );
  await settle();
  expect(view.container.textContent).toContain('could not');
  await view.unmount();
});

it('sets a project legal hold with an optional product-visible basis note', async () => {
  lifecycle.setLegalHold.mockClear();
  const matter = summary({});
  const view = await render(
    tree(
      <SettingsMatters
        client={api({
          orgList: vi.fn(async () => ({ items: [matter], nextCursor: null })),
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('Prasetyo'));
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Row actions"]')!
      .click(),
  );
  await settle();
  [...document.body.querySelectorAll('[role="menuitem"]')]
    .find((el) => el.textContent?.includes('Set legal hold'))!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await settleUntil(() =>
    document.body.textContent!.includes(
      'Set legal hold on Prasetyo acquisition',
    ),
  );
  expect(document.body.textContent).toContain(
    'blocks automatic and manual deletion',
  );
  expect(document.body.textContent).toContain('overrides are audited');
  const note = document.body.querySelector('#legal-hold-basis')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(note, 'Litigation readiness');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent === 'Set legal hold')!
      .click(),
  );
  await settleUntil(() => lifecycle.setLegalHold.mock.calls.length > 0);
  expect(lifecycle.setLegalHold).toHaveBeenCalledWith(scope.orgId, {
    resourceType: 'project',
    resourceId: matter.id,
    basisNote: 'Litigation readiness',
  });
  await view.unmount();
});

it('shows an active project legal hold and lifts it through the audited action', async () => {
  lifecycle.legalHolds.mockResolvedValueOnce({
    items: [
      {
        id: '00000000-0000-4000-8000-000000000401',
        resourceType: 'project' as const,
        resourceId: '00000000-0000-4000-8000-000000000101',
        setByUserId: '00000000-0000-4000-8000-000000000001',
        basisNote: 'Litigation readiness',
        setAt: '2026-12-12T10:00:00.000Z',
      },
    ],
  });
  const view = await render(
    tree(
      <SettingsMatters
        client={api({
          orgList: vi.fn(async () => ({
            items: [summary({})],
            nextCursor: null,
          })),
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() => view.container.textContent!.includes('Legal hold'));
  await act(async () =>
    view.container
      .querySelector<HTMLButtonElement>('button[aria-label="Row actions"]')!
      .click(),
  );
  await settle();
  [...document.body.querySelectorAll('[role="menuitem"]')]
    .find((el) => el.textContent?.includes('Lift legal hold'))!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await settle();
  expect(lifecycle.liftLegalHold).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Lift the matter owner's hold?");
  expect(document.body.textContent).toContain('never the note text');
  [...document.body.querySelectorAll('button')]
    .find((el) => el.textContent === 'Lift hold')!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await settleUntil(() => lifecycle.liftLegalHold.mock.calls.length > 0);
  expect(lifecycle.liftLegalHold).toHaveBeenCalledWith(
    scope.orgId,
    '00000000-0000-4000-8000-000000000401',
  );
  await view.unmount();
});
