import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IdentitySummary } from '@lexon/contracts';
import { expect, it, vi } from 'vitest';
import { LibraryEditorClient } from '../src/app/(workspace)/library/[scope]/[kind]/documents/[documentId]/library-editor-client';
import { render, settleUntil } from './render';

const documentId = '44444444-4444-4444-8444-444444444444';
const versionId = '33333333-3333-4333-8333-333333333333';
const editId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const workspace = vi.hoisted(() => ({
  identity: null as IdentitySummary | null,
}));
vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({ identity: workspace.identity }),
}));

const editorApi = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock('../src/modules/docx-editor/create-editor-api', () => ({
  createEditorApi: vi.fn(() => editorApi.current),
}));

const shellProps = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock('../src/modules/docx-editor/editor-shell', () => ({
  DocxEditorShell: (props: Record<string, unknown>) => {
    shellProps.current = props;
    return <div>wired library editor shell</div>;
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

it('wires a library DOCX document into the canonical editor shell with focusEdit', async () => {
  workspace.identity = identity;
  editorApi.current = {
    openEditor: vi.fn(async () => ({
      documentId,
      documentName: 'library.docx',
      currentVersionId: versionId,
      currentVersionNumber: 4,
      mediaType: docxMedia,
      access: 'owner',
      lock: null,
      draft: null,
    })),
  };
  shellProps.current = null;
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <LibraryEditorClient
        libraryScope="personal"
        kind="files"
        documentId={documentId}
        focusEditId={editId}
      />
    </QueryClientProvider>,
  );
  await settleUntil(() => shellProps.current !== null);
  expect(view.container.textContent).toContain('wired library editor shell');
  expect(shellProps.current).toMatchObject({
    client: editorApi.current,
    author: 'Dewi Lestari',
    userId: identity.user.id,
    initialVersionNumber: 4,
    focusEditId: editId,
  });
  await view.unmount();
});
