import type { ReactNode } from 'react';
import axe from 'axe-core';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  SkillDetail,
  SkillSummary,
  SkillsApi,
} from '../src/lib/skills-api';
import { SkillsPage } from '../src/components/skills/skills-page';
import { SkillDetailPage } from '../src/components/skills/skill-detail-page';
import { MatterPinnedSkillsCard } from '../src/components/skills/matter-pinned-skills-card';
import { render, settleUntil } from './render';

const listSpy = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/skills-api.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../src/lib/skills-api')>();
  return { ...original, createSkillsClient: () => ({ list: listSpy }) };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/skills',
  useSearchParams: () => new URLSearchParams(),
}));

const now = '2026-12-14T10:00:00.000Z';
const custom: SkillSummary = {
  key: 'custom:00000000-0000-4000-8000-000000000201',
  id: '00000000-0000-4000-8000-000000000201',
  slug: 'lease-termination-firm',
  name: 'lease-termination-firm',
  description: 'Commercial lease termination analysis.',
  scope: 'organization',
  enabled: true,
  enabledInOrg: true,
  referenceCount: 2,
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  updatedAt: now,
};
const detail: SkillDetail = {
  key: custom.key,
  id: custom.id,
  scope: custom.scope,
  visibility: 'organization',
  name: custom.name,
  description: custom.description,
  license: 'Firm confidential',
  compatibility: 'Lexon workspace',
  metadata: { practice_area: 'commercial-property' },
  body: '# Skill body\n\nEstablish the legal issue first.',
  enabled: true,
  enabledInOrg: true,
  references: [
    { path: 'references/notes.md', content: '# Notes', sortOrder: 0 },
  ],
  shares: [],
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  createdAt: now,
  updatedAt: now,
};
const api = {
  list: vi.fn(async () => ({ skills: [custom] })),
  create: vi.fn(),
  read: vi.fn(async () => detail),
  update: vi.fn(async () => detail),
  remove: vi.fn(),
  duplicate: vi.fn(),
  putReference: vi.fn(),
  deleteReference: vi.fn(),
  listShares: vi.fn(async () => ({ shares: [] })),
  putShare: vi.fn(),
  deleteShare: vi.fn(),
  setPreference: vi.fn(),
  setOrgEnabled: vi.fn(),
  listPins: vi.fn(async () => ({
    pins: [
      {
        skillKey: custom.key,
        pinnedByUserId: '00000000-0000-4000-8000-000000000001',
      },
    ],
  })),
  pin: vi.fn(),
  unpin: vi.fn(),
} as unknown as SkillsApi;
const scope = { orgId: 'org-1', userId: 'user-1', orgKind: 'team' as const };
const tree = (node: ReactNode) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {node}
  </QueryClientProvider>
);
async function scan(node: HTMLElement, context: string) {
  const results = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false } },
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
  });
  expect(
    results.violations.map(
      (v) =>
        `${v.id}: ${v.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
    context,
  ).toEqual([]);
}
async function catalogView() {
  const view = await render(tree(<SkillsPage client={api} scope={scope} />));
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  return view;
}
async function detailView() {
  const view = await render(
    tree(
      <SkillDetailPage
        client={api}
        scope={scope}
        skillKey={custom.key}
        searchMembers={async () => []}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('#skill-body') !== null);
  return view;
}
async function pinsView() {
  const view = await render(
    tree(
      <MatterPinnedSkillsCard
        client={api}
        projectId="00000000-0000-4000-8000-000000000101"
        canWrite
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  return view;
}

for (const theme of ['light', 'dark'] as const) {
  it(`skills catalog passes axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await catalogView();
    await scan(view.container, `${theme} catalog`);
    await view.unmount();
  });
  it(`skill detail editor passes axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await detailView();
    await scan(view.container, `${theme} detail editor`);
    await view.unmount();
  }, 15000);
  it(`matter pinned skills pass axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await pinsView();
    await scan(view.container, `${theme} matter pins`);
    await view.unmount();
  }, 15000);
}
