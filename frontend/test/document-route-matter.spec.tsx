import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { IdentitySummary } from '@lexon/contracts';
import { ChatClientError } from '../src/lib/chat-errors';
import { render, settle, settleUntil } from './render';

const workspace = vi.hoisted(() => ({
  identity: null as IdentitySummary | null,
}));
const matterDetail = vi.hoisted(() => vi.fn());
const pageProps = vi.hoisted(() => ({
  document: null as null | Record<string, unknown>,
  versions: null as null | Record<string, unknown>,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({
    id: '11111111-1111-4111-8111-111111111111',
    documentId: '22222222-2222-4222-8222-222222222222',
  }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({ identity: workspace.identity }),
}));
vi.mock('../src/lib/documents-api', () => ({
  createDocumentsClient: () => ({}),
}));
vi.mock('../src/lib/matters-api', () => ({
  createMattersClient: () => ({ detail: matterDetail }),
}));
vi.mock('../src/components/matters/documents/document-page', () => ({
  DocumentPage: (props: Record<string, unknown>) => {
    pageProps.document = props;
    return <div>wired document page</div>;
  },
}));
vi.mock('../src/components/matters/documents/document-versions-page', () => ({
  DocumentVersionsPage: (props: Record<string, unknown>) => {
    pageProps.versions = props;
    return <div>wired versions page</div>;
  },
}));

import DocumentRoute from '../src/app/(workspace)/matters/[id]/documents/[documentId]/page';
import DocumentVersionsRoute from '../src/app/(workspace)/matters/[id]/documents/[documentId]/versions/page';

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

function tree(node: ReactNode) {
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

afterEach(() => {
  workspace.identity = identity;
  matterDetail.mockReset();
  pageProps.document = null;
  pageProps.versions = null;
  document.body.innerHTML = '';
});

it('the document route waits for matter metadata instead of silently downgrading access and chrome', async () => {
  workspace.identity = identity;
  matterDetail.mockImplementation(() => new Promise(() => {}));
  const view = await render(tree(<DocumentRoute />));
  await settle();
  expect(view.container.textContent).toContain('');
  expect(
    view.container.querySelector('[data-slot="loading-state"]'),
  ).not.toBeNull();
  expect(pageProps.document).toBeNull();
  await view.unmount();
});

it('the document route makes matter metadata failure retryable', async () => {
  workspace.identity = identity;
  matterDetail.mockRejectedValue(
    new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
  );
  const view = await render(tree(<DocumentRoute />));
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('We could not load the matter'),
  );
  expect(pageProps.document).toBeNull();
  expect(view.container.textContent).toContain('Try again');
  await view.unmount();
});

it('the versions route applies the same explicit matter loading and failure model', async () => {
  workspace.identity = identity;
  matterDetail.mockRejectedValue(
    new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
  );
  const view = await render(tree(<DocumentVersionsRoute />));
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('We could not load the matter'),
  );
  expect(pageProps.versions).toBeNull();
  await view.unmount();
});
