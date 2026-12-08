import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IdentitySummary } from '@lexon/contracts';
import { expect, it, vi } from 'vitest';
import { LibraryCollectionClient } from '../src/app/(workspace)/library/[scope]/[kind]/library-collection-client';
import { render, settle } from './render';

const workspace = vi.hoisted(() => ({
  identity: null as IdentitySummary | null,
}));
vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({ identity: workspace.identity }),
}));
const pageProps = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock('../src/components/library/library-page', () => ({
  LibraryPage: (props: Record<string, unknown>) => {
    pageProps.current = props;
    return <div>wired library page</div>;
  },
}));

const identity: IdentitySummary = {
  version: 1,
  user: {
    version: 1,
    id: '00000000-0000-4000-8000-000000000011',
    name: 'Dewi Lestari',
    email: 'dewi@example.test',
    emailVerified: true,
    onboardingCompleted: true,
    twoFactorEnabled: true,
    jobTitle: null,
  },
  organization: {
    version: 1,
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Kantor Hukum Nusantara',
    slug: 'khn',
    kind: 'team',
    state: 'active',
    require2fa: false,
    role: 'admin',
    createdAt: '2026-11-01T00:00:00Z',
  },
  platformAdmin: false,
  organizationMemberCount: 12,
};

it('shows the workspace loading state before identity is ready', async () => {
  workspace.identity = null;
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <LibraryCollectionClient libraryScope="firm" kind="templates" />
    </QueryClientProvider>,
  );
  expect(view.container.textContent).toContain('Verifying your workspace');
  await view.unmount();
});

it('wires the route collection and workspace identity into the library page', async () => {
  workspace.identity = identity;
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <LibraryCollectionClient libraryScope="firm" kind="templates" />
    </QueryClientProvider>,
  );
  await settle();
  expect(view.container.textContent).toContain('wired library page');
  expect(pageProps.current).toMatchObject({
    tenantKey: `${identity.organization.id}:${identity.user.id}`,
    libraryScope: 'firm',
    kind: 'templates',
    organizationKind: 'team',
    organizationName: 'Kantor Hukum Nusantara',
    userName: 'Dewi Lestari',
    orgRole: 'admin',
  });
  expect(pageProps.current?.client).toBeTruthy();
  await view.unmount();
});
