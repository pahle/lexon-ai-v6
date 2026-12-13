import { test, expect, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, settle } from './render';

// The row menu ("More actions for <name>") holds Remove.
async function chooseRemove(container: HTMLElement) {
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>(
        'button[aria-label^="More actions for"]',
      )
      ?.click(),
  );
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent?.trim() === 'Remove')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settle();
}
import type { OrganizationSummary } from '@lexon/contracts';

const api = vi.hoisted(() => ({
  changeMemberRole: vi.fn(async () => undefined),
  removeMember: vi.fn(async () => undefined),
  leaveOrganization: vi.fn(async () => undefined),
  createInvitation: vi.fn(async () => undefined),
  resendInvitation: vi.fn(async () => undefined),
  cancelInvitation: vi.fn(async () => undefined),
  updateOrganization: vi.fn(async () => ({
    version: 1,
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Hukum Nusantara',
    slug: 'hukum-nusantara',
    kind: 'team',
    state: 'active',
    require2fa: true,
    role: 'owner',
    createdAt: '2026-11-01T00:00:00.000Z',
  })),
}));
const presentationFixture = vi.hoisted(() => ({
  invitationItems: null as unknown[] | null,
  memberItems: null as unknown[] | null,
  currentUserId: '00000000-0000-4000-8000-000000000099',
}));
const refreshIdentity = vi.hoisted(() => vi.fn(async () => undefined));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/lifecycle-api', () => ({
  lifecycleApi: {
    organizationDeletionStatus: vi.fn(async () => ({ job: null })),
    requestOrganizationDeletion: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({
    identity: { user: { id: presentationFixture.currentUserId } },
    refreshIdentity,
  }),
}));
vi.mock('../src/components/organizations/page-state', () => ({
  identityApi: api,
  identityMessage: () =>
    'Unable to complete this action. Refresh and check your access.',
  QueryFailure: () => <div role="alert">Unable to load data.</div>,
  useCursorPage: (key: readonly unknown[]) => ({
    query: {
      data: {
        items:
          key[2] === 'invitations'
            ? (presentationFixture.invitationItems ?? [
                {
                  version: 1,
                  id: '00000000-0000-4000-8000-000000000021',
                  organizationId: '00000000-0000-4000-8000-000000000002',
                  organizationName: 'Hukum Nusantara',
                  email: 'dewi@example.test',
                  role: 'member',
                  purpose: 'team',
                  status: 'pending',
                  createdAt: '2026-11-01T00:00:00.000Z',
                  expiresAt: '2026-11-08T00:00:00.000Z',
                },
              ])
            : (presentationFixture.memberItems ?? [
                {
                  version: 1,
                  id: '00000000-0000-4000-8000-000000000011',
                  userId: '00000000-0000-4000-8000-000000000012',
                  organizationId: '00000000-0000-4000-8000-000000000002',
                  name: 'Dewi Lestari',
                  email: 'dewi@example.test',
                  role: 'admin',
                  createdAt: '2026-11-01T00:00:00.000Z',
                },
              ]),
        pageInfo: { nextCursor: null },
      },
      error: null,
    },
    pagination: null,
  }),
}));
import { Members } from '../src/components/organizations/members';
import { Invitations } from '../src/components/organizations/invitations';
import { OrganizationSettings } from '../src/components/organizations/organization-settings';

const team: OrganizationSummary = {
  version: 1,
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Hukum Nusantara',
  slug: 'hukum-nusantara',
  kind: 'team',
  state: 'active',
  require2fa: false,
  role: 'owner',
  createdAt: '2026-11-01T00:00:00.000Z',
};

test('members uses the prototype table, role selector, and eligible invite action', async () => {
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
    </QueryClientProvider>,
  );

  expect(view.container.querySelector('table')).not.toBeNull();
  expect(view.container.textContent).toContain('Dewi Lestari');
  expect(view.container.textContent).toContain('dewi@example.test');
  expect(
    view.container.querySelector(
      '[role="combobox"][aria-label="Role for Dewi Lestari"]',
    ),
  ).not.toBeNull();
  expect(
    view.container.querySelector('[aria-label="Role for Dewi Lestari"]')
      ?.textContent,
  ).toContain('Admin');
  expect(
    view.container.querySelector('[aria-label="Role for Dewi Lestari"]')
      ?.textContent,
  ).not.toBe('admin');
  expect(
    view.container.querySelector('table')?.parentElement?.className,
  ).not.toMatch(/rounded-md|border/);
  const emailLine = [...view.container.querySelectorAll('span')].find(
    (el) => el.textContent === 'dewi@example.test',
  );
  expect(emailLine?.className).toContain('max-md:wrap-anywhere');
  expect(emailLine?.className).not.toContain('truncate');
  expect(view.container.textContent).toContain('Invite people');
  expect(view.container.textContent).not.toContain('Make admin');
  window.history.replaceState(null, '', '/workspace?settings=members');
  await act(async () =>
    [...view.container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Invite people'))!
      .click(),
  );
  expect(router.replace.mock.calls.at(-1)?.[0]).toContain(
    'settings=invitations',
  );

  await view.unmount();
});

test('invitation email lines wrap on mobile instead of truncating', async () => {
  presentationFixture.invitationItems = [
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000031',
      organizationId: team.id,
      organizationName: team.name,
      email: 'wrap@example.test',
      role: 'member',
      purpose: 'team',
      status: 'pending',
      createdAt: '2026-11-01T00:00:00.000Z',
      expiresAt: new Date(2026, 10, 15, 18, 2).toISOString(),
    },
  ];
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  const email = [...view.container.querySelectorAll('span')].find(
    (el) => el.textContent === 'wrap@example.test',
  );
  expect(email?.className).toContain('max-md:wrap-anywhere');
  expect(email?.className).not.toContain('truncate');
  expect(email?.nextElementSibling?.className).toContain(
    'max-md:wrap-anywhere',
  );
  expect(email?.nextElementSibling?.className).not.toContain('truncate');
  presentationFixture.invitationItems = null;
  await view.unmount();
});

test('General saves name/slug separately from the existing 2FA setting mutation', async () => {
  const view = await render(<OrganizationSettings organization={team} />);
  const nameLabel = view.container.querySelector(
    'label[for="organization-name"]',
  )!;
  expect(nameLabel.parentElement?.className).not.toContain('md:text-right');
  const twoFactorSwitch = view.container.querySelector<HTMLButtonElement>(
    '[role="switch"][aria-label="Require two-factor authentication"]',
  )!;
  await act(async () => twoFactorSwitch.click());
  expect(api.updateOrganization).toHaveBeenCalledWith(team.id, {
    require2fa: true,
  });

  const name =
    view.container.querySelector<HTMLInputElement>('input[name="name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(name, '');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () =>
    [...view.container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Save changes'))!
      .click(),
  );
  expect(name.getAttribute('aria-describedby')).toBeTruthy();
  const errorId = name.getAttribute('aria-describedby');
  expect(document.getElementById(errorId!)).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(name, 'Hukum Nusantara Baru');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () =>
    [...view.container.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Save changes'))!
      .click(),
  );
  expect(api.updateOrganization).toHaveBeenLastCalledWith(team.id, {
    name: 'Hukum Nusantara Baru',
    slug: team.slug,
  });
  await view.unmount();
});

test('member removal and invitation cancellation are named confirmations', async () => {
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  expect(
    view.container.querySelector('[aria-label="Invitation role"]')?.textContent,
  ).toContain('Member');
  expect(
    view.container.querySelector('[aria-label="Invitation role"]')?.textContent,
  ).not.toBe('member');
  // The prototype's row menu: an icon button whose menu holds Remove.
  const more = view.container.querySelector<HTMLButtonElement>(
    'button[aria-label="More actions for Dewi Lestari"]',
  )!;
  expect(more.className).not.toContain('text-destructive');
  await chooseRemove(view.container);
  expect(document.body.textContent).toContain(
    'Remove Dewi Lestari from Hukum Nusantara?',
  );
  const memberDialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    [...memberDialog.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .click(),
  );
  expect(api.removeMember).not.toHaveBeenCalled();

  const cancelInvitation = [...view.container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Cancel',
  )!;
  // An outline trigger with explicit text (LEX-DS-001 §2), not a red one.
  expect(cancelInvitation.className).toContain('text-muted-foreground');
  expect(cancelInvitation.className).not.toContain('text-destructive');
  await act(async () => cancelInvitation.click());
  expect(document.body.textContent).toContain(
    'Cancel the invitation to dewi@example.test?',
  );
  const invitationDialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    [...invitationDialog.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Keep invitation'))!
      .click(),
  );
  expect(api.cancelInvitation).not.toHaveBeenCalled();

  await act(async () => cancelInvitation.click());
  const dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () => [...dialog.querySelectorAll('button')].at(-1)!.click());
  expect(api.cancelInvitation).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith('Invitation cancelled.');
  await view.unmount();
});

test('failed member and invitation actions expose safe errors in their open confirmations', async () => {
  api.removeMember.mockRejectedValueOnce(new Error('private remove detail'));
  api.leaveOrganization.mockRejectedValueOnce(
    new Error('private leave detail'),
  );
  api.cancelInvitation.mockRejectedValueOnce(
    new Error('private invitation detail'),
  );
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  const expectActiveDialogAlert = () => {
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toContain(
      'Unable to complete this action.',
    );
    expect(dialog?.textContent).not.toContain('private');
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
  };

  await chooseRemove(view.container);
  let dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    dialog
      .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')!
      .click(),
  );
  expect(api.removeMember).toHaveBeenCalledTimes(1);
  expectActiveDialogAlert();

  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .click(),
  );
  await act(async () =>
    [...view.container.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Leave organization')!
      .click(),
  );
  dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    dialog
      .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')!
      .click(),
  );
  expect(api.leaveOrganization).toHaveBeenCalledTimes(1);
  expectActiveDialogAlert();

  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .click(),
  );
  await act(async () =>
    [...view.container.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .click(),
  );
  dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    dialog
      .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')!
      .click(),
  );
  expect(api.cancelInvitation).toHaveBeenCalledTimes(1);
  expectActiveDialogAlert();
  await view.unmount();
});

test('resending one invitation labels only that row pending and resets after failure and success', async () => {
  presentationFixture.invitationItems = [
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000021',
      organizationId: team.id,
      organizationName: team.name,
      email: 'dewi@example.test',
      role: 'member',
      purpose: 'team',
      status: 'pending',
      createdAt: '2026-11-01T00:00:00.000Z',
      expiresAt: new Date(2026, 10, 15, 18, 2).toISOString(),
    },
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000022',
      organizationId: team.id,
      organizationName: team.name,
      email: 'ayu@example.test',
      role: 'admin',
      purpose: 'team',
      status: 'pending',
      createdAt: '2026-11-02T00:00:00.000Z',
      expiresAt: new Date(2026, 10, 22, 18, 2).toISOString(),
    },
  ];
  api.resendInvitation.mockReset();
  let rejectResend!: (error: Error) => void;
  api.resendInvitation.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectResend = reject;
      }),
  );
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  const rows = [...view.container.querySelectorAll('tbody tr')];
  const firstResend = rows[0]!.querySelector<HTMLButtonElement>('button')!;
  const secondResend = rows[1]!.querySelector<HTMLButtonElement>('button')!;
  const send = [
    ...view.container.querySelectorAll<HTMLButtonElement>('button'),
  ].find((button) => button.textContent?.includes('Send invitation'))!;
  const inviteEmail = view.container.querySelector<HTMLInputElement>(
    'input[name="email"]',
  )!;
  const cancelButtons = rows.map((row) =>
    [...row.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Cancel',
    )!,
  );

  await act(async () => firstResend.click());
  expect(
    firstResend.querySelector('[aria-live="polite"]')?.textContent,
  ).toContain('Resending…');
  expect(secondResend.querySelector('[aria-live="polite"]')).toBeNull();
  expect(send.querySelector('[aria-live="polite"]')).toBeNull();
  expect(send.disabled).toBe(true);
  expect(inviteEmail.disabled).toBe(true);
  expect(secondResend.disabled).toBe(true);
  expect(cancelButtons.every((button) => button.disabled)).toBe(true);
  expect(api.resendInvitation).toHaveBeenCalledTimes(1);
  expect(api.resendInvitation).toHaveBeenCalledWith(
    '00000000-0000-4000-8000-000000000021',
  );

  await act(async () => rejectResend(new Error('network failure')));
  expect(firstResend.querySelector('[aria-live="polite"]')).toBeNull();
  expect(firstResend.disabled).toBe(false);
  expect(send.disabled).toBe(false);
  expect(inviteEmail.disabled).toBe(false);

  let resolveResend!: (value: undefined) => void;
  api.resendInvitation.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveResend = resolve;
      }),
  );
  await act(async () => firstResend.click());
  expect(
    firstResend.querySelector('[aria-live="polite"]')?.textContent,
  ).toContain('Resending…');
  await act(async () => resolveResend(undefined));
  expect(firstResend.querySelector('[aria-live="polite"]')).toBeNull();
  expect(firstResend.disabled).toBe(false);
  expect(send.disabled).toBe(false);
  expect(inviteEmail.disabled).toBe(false);
  presentationFixture.invitationItems = null;
  await view.unmount();
});

test('invitation rows print the 7-day copy and day-month-year expiry dates', async () => {
  presentationFixture.invitationItems = [
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000021',
      organizationId: team.id,
      organizationName: team.name,
      email: 'dewi@example.test',
      role: 'member',
      purpose: 'team',
      status: 'pending',
      createdAt: '2026-11-01T00:00:00.000Z',
      expiresAt: new Date(2026, 10, 15, 18, 2).toISOString(),
    },
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000022',
      organizationId: team.id,
      organizationName: team.name,
      email: 'ayu@example.test',
      role: 'admin',
      purpose: 'team',
      status: 'pending',
      createdAt: '2026-11-02T00:00:00.000Z',
      expiresAt: new Date(2026, 10, 22, 18, 2).toISOString(),
    },
  ];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 10) });
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  // Prototype copy and format: "expires after 7 days", "Expires 15 Nov 2026".
  expect(view.container.textContent).toContain('expires after 7 days');
  expect(view.container.textContent).toContain('Expires 15 Nov 2026');
  expect(view.container.textContent).toContain('Expires 22 Nov 2026');
  vi.useRealTimers();
  presentationFixture.invitationItems = null;
  await view.unmount();
});

test('a pending invitation past its expiry reads Expired in red text, a future one reads Expires', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 20) });
  const base = {
    version: 1 as const,
    organizationId: team.id,
    organizationName: team.name,
    role: 'member' as const,
    purpose: 'team' as const,
    status: 'pending' as const,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
  presentationFixture.invitationItems = [
    {
      ...base,
      id: '00000000-0000-4000-8000-000000000031',
      email: 'past@example.test',
      expiresAt: new Date(2026, 10, 15, 18, 2).toISOString(),
    },
    {
      ...base,
      id: '00000000-0000-4000-8000-000000000032',
      email: 'future@example.test',
      expiresAt: new Date(2026, 10, 25, 18, 2).toISOString(),
    },
  ];
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Invitations organization={team} />
    </QueryClientProvider>,
  );
  const text = view.container.textContent ?? '';
  expect(text).toContain('Expired 15 Nov 2026');
  expect(text).not.toContain('Expires 15 Nov 2026');
  expect(text).toContain('Expires 25 Nov 2026');
  const past = [...view.container.querySelectorAll('span')].find(
    (node) => node.textContent === 'Expired 15 Nov 2026',
  );
  expect(past?.className).toContain('text-lexon-red-text');
  vi.useRealTimers();
  presentationFixture.invitationItems = null;
  await view.unmount();
});

test('current member is first, has plain role text, and cannot be removed', async () => {
  presentationFixture.currentUserId = 'current-user';
  presentationFixture.memberItems = [
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000011',
      userId: 'other-user',
      organizationId: team.id,
      name: 'Avery Other',
      email: 'avery@example.test',
      role: 'member',
      createdAt: '2026-11-01T00:00:00.000Z',
    },
    {
      version: 1,
      id: '00000000-0000-4000-8000-000000000010',
      userId: 'current-user',
      organizationId: team.id,
      name: 'Maya Chen',
      email: 'maya@example.test',
      role: 'owner',
      createdAt: '2026-10-01T00:00:00.000Z',
    },
  ];
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
    </QueryClientProvider>,
  );
  const rows = [...view.container.querySelectorAll('tbody tr')];
  expect(rows[0]?.textContent).toContain('Maya Chen (you)');
  expect(rows[0]?.querySelector('[role="combobox"]')).toBeNull();
  expect(rows[0]?.textContent).toContain('Owner');
  expect(rows[0]?.textContent).not.toContain('Remove');
  expect(rows[1]?.textContent).toContain('Avery Other');
  expect(
    rows[1]?.querySelector('[aria-label="Role for Avery Other"]'),
  ).not.toBeNull();
  expect(
    rows[1]?.querySelector('[aria-label="More actions for Avery Other"]'),
  ).not.toBeNull();
  expect(rows[0]?.querySelector('[aria-label^="More actions for"]')).toBeNull();
  presentationFixture.memberItems = null;
  presentationFixture.currentUserId = '00000000-0000-4000-8000-000000000099';
  await view.unmount();
});

test('removing a member refreshes the identity once after the mutation succeeds', async () => {
  refreshIdentity.mockClear();
  api.removeMember.mockClear();
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
    </QueryClientProvider>,
  );
  await chooseRemove(view.container);
  const dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    dialog
      .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')!
      .click(),
  );
  expect(api.removeMember).toHaveBeenCalledTimes(1);
  expect(refreshIdentity).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('a failed member removal does not refresh the identity', async () => {
  refreshIdentity.mockClear();
  api.removeMember.mockRejectedValueOnce(new Error('nope'));
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
    </QueryClientProvider>,
  );
  await chooseRemove(view.container);
  const dialog = document.body.querySelector('[role="alertdialog"]')!;
  await act(async () =>
    dialog
      .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')!
      .click(),
  );
  expect(refreshIdentity).not.toHaveBeenCalled();
  await view.unmount();
});

test('organization section titles are serif h2 elements', async () => {
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Members organization={team} />
      <Invitations organization={team} />
      <OrganizationSettings organization={team} />
    </QueryClientProvider>,
  );
  const titles = [
    ...view.container.querySelectorAll('section > h2, section > header > h2'),
  ];
  expect(titles.map((title) => title.textContent)).toEqual([
    'Members',
    'Invitations',
    'General',
  ]);
  for (const title of titles) {
    expect(title.className).toContain('font-serif');
    expect(title.className).not.toContain('text-lg');
  }
  await view.unmount();
});
