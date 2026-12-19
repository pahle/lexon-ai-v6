import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { IdentitySummary } from '@lexon/contracts';
import { ChatClientError } from '../src/lib/chat-errors';
import type { ProjectDetail } from '../src/lib/matters-api';
import { render, settleUntil } from './render';

const api = vi.hoisted(() => ({
  matterDetail: vi.fn(),
  documentDetail: vi.fn(),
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
  useWorkspace: () => ({ identity }),
}));
vi.mock('../src/lib/matters-api', () => ({
  createMattersClient: () => ({ detail: api.matterDetail }),
}));
vi.mock('../src/lib/documents-api', () => ({
  createDocumentsClient: () => ({ detail: api.documentDetail }),
}));
vi.mock('@/modules/docx-editor/editor-shell', () => ({
  DocxEditorShell: () => <div>Canonical DOCX editor</div>,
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

const accessibleMatter: ProjectDetail = {
  version: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'PT Sinar Abadi',
  matterNumber: null,
  practiceArea: null,
  owner: {
    userId: '00000000-0000-4000-8000-000000000011',
    name: 'Dewi Lestari',
    email: 'dewi@example.test',
  },
  myRole: 'owner',
  memberCount: 1,
  chatCount: 0,
  lastActivityAt: '2026-12-01T09:00:05.000Z',
  createdAt: '2026-12-01T09:00:00.000Z',
  instructions: null,
};

function httpError(status: number) {
  return new ChatClientError('AI_INTERNAL', status);
}

afterEach(() => {
  api.matterDetail.mockReset();
  api.documentDetail.mockReset();
  document.body.innerHTML = '';
});

it('shows document-not-found for a missing document inside an accessible matter', async () => {
  api.matterDetail.mockResolvedValue(accessibleMatter);
  api.documentDetail.mockRejectedValue(httpError(404));

  const view = await render(tree(<DocumentRoute />));
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Document not found'),
  );

  expect(view.container.textContent).toContain(
    'This document was deleted, or you do not have access to it. Ask the matter owner if you expected to see it.',
  );
  await view.unmount();
});

it('shows the same document-not-found state when the matter is inaccessible', async () => {
  api.matterDetail.mockRejectedValue(httpError(404));
  api.documentDetail.mockRejectedValue(httpError(404));

  const view = await render(tree(<DocumentRoute />));
  await settleUntil(() => {
    const text = view.container.textContent ?? '';
    return (
      text.includes('Document not found') ||
      text.includes('We could not load the matter')
    );
  });

  expect(view.container.textContent).toContain('Document not found');
  expect(view.container.textContent).not.toContain(
    'We could not load the matter',
  );
  expect(view.container.textContent).toContain(
    'This document was deleted, or you do not have access to it. Ask the matter owner if you expected to see it.',
  );
  await view.unmount();
});

it('shows document-not-found on the versions route when the matter is inaccessible', async () => {
  api.matterDetail.mockRejectedValue(httpError(404));
  api.documentDetail.mockRejectedValue(httpError(404));

  const view = await render(tree(<DocumentVersionsRoute />));
  await settleUntil(() => {
    const text = view.container.textContent ?? '';
    return (
      text.includes('Document not found') ||
      text.includes('We could not load the matter')
    );
  });

  expect(view.container.textContent).toContain('Document not found');
  expect(view.container.textContent).not.toContain(
    'We could not load the matter',
  );
  await view.unmount();
});
