import { test, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from './render';
import type {
  OrganizationDeletionStatusResponse,
  OrganizationSummary,
} from '@lexon/contracts';
import { OrganizationSettings } from '../src/components/organizations/organization-settings';
import { OrganizationPage } from '../src/components/organizations/organization-page';
const deletionApi = vi.hoisted(() => ({
  requestOrganizationDeletion: vi.fn(async () => ({
    id: '00000000-0000-4000-8000-000000000701',
    status: 'queued' as const,
  })),
  organizationDeletionStatus: vi.fn(
    async (): Promise<OrganizationDeletionStatusResponse> => ({ job: null }),
  ),
}));
const workspaceState = vi.hoisted(() => ({ identity: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: deletionApi }));
vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({ identity: workspaceState.identity }),
}));
function organizationSettings(organization: OrganizationSummary) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <OrganizationSettings organization={organization} />
    </QueryClientProvider>
  );
}

const personal: OrganizationSummary = {
  version: 1,
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Private name',
  slug: 'internal-personal',
  kind: 'personal',
  state: 'active',
  require2fa: false,
  role: 'owner',
  createdAt: '2026-11-01T00:00:00Z',
};
const team: OrganizationSummary = {
  ...personal,
  id: '00000000-0000-4000-8000-000000000002',
  kind: 'team',
  name: 'Protected team',
  slug: 'protected-team',
  role: 'member',
  require2fa: true,
};
test('Personal and nonowners have no organization edit or invitation controls', async () => {
  for (const organization of [personal, team]) {
    const view = await render(organizationSettings(organization));
    expect(view.container.querySelector('form')).toBeNull();
    await view.unmount();
  }
});

test('General presents right-aligned organization controls and a distinct 2FA switch', async () => {
  const owner = { ...team, role: 'owner' as const };
  const view = await render(organizationSettings(owner));
  expect(view.container.querySelector('input[name="name"]')).not.toBeNull();
  expect(view.container.querySelector('input[name="slug"]')).not.toBeNull();
  expect(
    view.container.querySelector(
      '[role="switch"][aria-label="Require two-factor authentication"]',
    ),
  ).not.toBeNull();
  expect(
    [...view.container.querySelectorAll('button')].some((button) =>
      button.textContent?.includes('Save changes'),
    ),
  ).toBe(true);
  await view.unmount();
});

test('organization route gates deny unauthorized sections before protected data loads', async () => {
  const member = {
    version: 1 as const,
    user: {
      version: 1 as const,
      id: '00000000-0000-4000-8000-000000000003',
      email: 'member@example.test',
      name: 'Team Member',
      emailVerified: true,
      twoFactorEnabled: false,
      jobTitle: null,
      onboardingCompleted: true,
    },
    organization: { ...team, role: 'member' as const },
    platformAdmin: false,
    organizationMemberCount: 1,
  };
  const unauthorized = [
    { view: 'invitations' as const },
    { view: 'general' as const },
    {
      view: 'general' as const,
      identity: {
        ...member,
        organization: personal,
        organizationMemberCount: null,
      },
    },
  ];
  const fetcher = vi.fn(async () => {
    throw new Error('protected organization fetch should not run');
  });
  vi.stubGlobal('fetch', fetcher);
  for (const item of unauthorized) {
    workspaceState.identity = item.identity ?? member;
    const view = await render(
      <QueryClientProvider client={new QueryClient()}>
        <OrganizationPage view={item.view} />
      </QueryClientProvider>,
    );
    expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    await view.unmount();
  }
  vi.unstubAllGlobals();
});

test('role refresh removes a formerly allowed settings view and its cached data', async () => {
  const owner = {
    version: 1 as const,
    user: {
      version: 1 as const,
      id: '00000000-0000-4000-8000-000000000003',
      email: 'owner@example.test',
      name: 'Team Owner',
      emailVerified: true,
      twoFactorEnabled: false,
      jobTitle: null,
      onboardingCompleted: true,
    },
    organization: { ...team, role: 'owner' as const },
    platformAdmin: false,
    organizationMemberCount: 1,
  };
  const queryClient = new QueryClient();
  const protectedKey = ['tenant', team.id, 'members', 'start'] as const;
  queryClient.setQueryData(protectedKey, { items: ['protected'] });
  workspaceState.identity = owner;
  const view = await render(
    <QueryClientProvider client={queryClient}>
      <OrganizationPage view="general" />
    </QueryClientProvider>,
  );
  expect(view.container.querySelector('h2')?.textContent).toBe('General');
  workspaceState.identity = {
    ...owner,
    organization: { ...team, role: 'member' },
  };
  await view.rerender(
    <QueryClientProvider client={queryClient}>
      <OrganizationPage view="general" />
    </QueryClientProvider>,
  );
  expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
  expect(queryClient.getQueryData(protectedKey)).toBeUndefined();
  await view.unmount();
});

test('Personal active organization never loads team membership data', async () => {
  workspaceState.identity = {
    version: 1,
    user: {
      version: 1,
      id: '00000000-0000-4000-8000-000000000003',
      email: 'member@example.test',
      name: 'Team Member',
      emailVerified: true,
      twoFactorEnabled: false,
      jobTitle: null,
      onboardingCompleted: true,
    },
    organization: personal,
    platformAdmin: false,
    organizationMemberCount: null,
  };
  const fetcher = vi.fn(async () => {
    throw new Error('old organization data should not load');
  });
  vi.stubGlobal('fetch', fetcher);
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <OrganizationPage view="members" />
    </QueryClientProvider>,
  );
  expect(view.container.textContent).toContain(
    'You do not have access to this organization setting.',
  );
  expect(fetcher).not.toHaveBeenCalled();
  await view.unmount();
  vi.unstubAllGlobals();
});

test('organization deletion requires exact name and irreversible confirmation', async () => {
  const owner = { ...team, role: 'owner' as const, name: 'Protected team' };
  const view = await render(organizationSettings(owner));
  const open = [...view.container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Delete organization',
  )!;
  open.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain('Delete Protected team?'),
  );
  const dialog = document.body.querySelector('[role="alertdialog"]')!;
  const overlay = document.body.querySelector(
    '[data-slot="alert-dialog-overlay"]',
  )!;
  expect(overlay.className).toContain('z-[60]');
  expect(dialog.className).toContain('z-[60]');
  expect(dialog.textContent).toContain('workspace becomes unavailable');
  expect(dialog.textContent).toContain('documented retention window');
  expect(dialog.textContent).not.toContain('encryption key');
  expect(dialog.textContent).not.toContain('crypto-shredding');
  const input = dialog.querySelector('input:not([type="checkbox"])')!;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!.call(input, 'Protected team');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(
    dialog.querySelector('input[type="checkbox"]')?.getAttribute('aria-hidden'),
  ).toBe('true');
  const checkbox = dialog.querySelector('[role="checkbox"]')!;
  checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await vi.waitFor(() =>
    expect(
      (
        dialog.querySelector(
          '[data-slot="alert-dialog-action"]',
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  (
    dialog.querySelector(
      '[data-slot="alert-dialog-action"]',
    ) as HTMLButtonElement
  ).click();
  await vi.waitFor(() =>
    expect(deletionApi.requestOrganizationDeletion).toHaveBeenCalledWith(
      owner.id,
      {
        organizationName: 'Protected team',
        confirmIrreversible: true,
      },
    ),
  );
  await vi.waitFor(() =>
    expect(dialog.textContent).toContain('Deleting organization data…'),
  );
  expect(dialog.textContent).toContain('Deleting organization');
  expect(dialog.textContent).not.toContain('crypto-shredding');
  expect(dialog.textContent).not.toContain('Organization deletion started');
  await view.unmount();
});

test('organization deletion shows live queued and failed job states honestly', async () => {
  deletionApi.organizationDeletionStatus.mockResolvedValueOnce({
    job: {
      id: '00000000-0000-4000-8000-000000000702',
      status: 'queued',
      errorCode: null,
      createdAt: '2026-12-13T08:00:00.000Z',
      startedAt: null,
      completedAt: null,
    },
  });
  const owner = { ...team, role: 'owner' as const };
  const view = await render(organizationSettings(owner));
  await vi.waitFor(() =>
    expect(view.container.textContent).toContain('Deletion queued'),
  );
  expect(view.container.textContent).toContain(
    'The workspace becomes unavailable when deletion completes.',
  );
  await view.unmount();

  deletionApi.organizationDeletionStatus.mockResolvedValueOnce({
    job: {
      id: '00000000-0000-4000-8000-000000000703',
      status: 'failed',
      errorCode: 'DEK_DESTROY_FAILED',
      createdAt: '2026-12-13T08:00:00.000Z',
      startedAt: '2026-12-13T08:01:00.000Z',
      completedAt: '2026-12-13T08:02:00.000Z',
    },
  });
  const failedView = await render(organizationSettings(owner));
  await vi.waitFor(() =>
    expect(failedView.container.textContent).toContain('Deletion failed'),
  );
  expect(
    failedView.container.querySelector('[role="alert"]')?.textContent,
  ).not.toContain('DEK_DESTROY_FAILED');
  const diagnostics = failedView.container.querySelector('details');
  expect(diagnostics?.hasAttribute('open')).toBe(false);
  expect(diagnostics?.textContent).toContain('DEK_DESTROY_FAILED');
  deletionApi.requestOrganizationDeletion.mockClear();
  const openFailed = [...failedView.container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Delete organization',
  )!;
  openFailed.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain(
      'Organization deletion is not complete',
    ),
  );
  const failedDialog = document.body.querySelector('[role="alertdialog"]')!;
  expect(failedDialog.textContent).toContain(
    'Retry deletion or contact support if it fails again.',
  );
  const retry = [...failedDialog.querySelectorAll('button')].find(
    (button) => button.textContent === 'Retry verification',
  )! as HTMLButtonElement;
  retry.click();
  await vi.waitFor(() =>
    expect(deletionApi.requestOrganizationDeletion).toHaveBeenCalledWith(
      owner.id,
      { organizationName: owner.name, confirmIrreversible: true },
    ),
  );
  await failedView.unmount();
});
