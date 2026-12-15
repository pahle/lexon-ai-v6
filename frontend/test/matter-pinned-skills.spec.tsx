import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SkillDetail, SkillsApi } from '../src/lib/skills-api';
import { MatterPinnedSkillsCard } from '../src/components/skills/matter-pinned-skills-card';
import { render, settle, settleUntil } from './render';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const projectId = '00000000-0000-4000-8000-000000000101';
const userId = '00000000-0000-4000-8000-000000000001';
const detail = (over: Partial<SkillDetail>): SkillDetail => ({
  key: 'builtin:uu-pdp-compliance',
  id: null,
  scope: 'built_in',
  visibility: 'organization',
  name: 'uu-pdp-compliance',
  description: 'UU PDP compliance.',
  license: null,
  compatibility: null,
  metadata: null,
  body: '# Body',
  enabled: true,
  enabledInOrg: true,
  references: [],
  shares: [],
  role: null,
  canEdit: false,
  canDelete: false,
  canManageShares: false,
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  ...over,
});
const pdp = detail({});
const lease = detail({
  key: 'custom:00000000-0000-4000-8000-000000000201',
  id: '00000000-0000-4000-8000-000000000201',
  scope: 'organization',
  name: 'lease-termination-firm',
  description: 'Lease termination.',
});
const api = (over: Partial<SkillsApi>): SkillsApi =>
  ({
    list: vi.fn(async () => ({
      skills: [
        {
          key: pdp.key,
          id: null,
          slug: pdp.name,
          name: pdp.name,
          description: pdp.description,
          scope: pdp.scope,
          enabled: true,
          enabledInOrg: true,
          referenceCount: 0,
          role: null,
          canEdit: false,
          canDelete: false,
          canManageShares: false,
          updatedAt: pdp.updatedAt,
        },
        {
          key: lease.key,
          id: lease.id,
          slug: lease.name,
          name: lease.name,
          description: lease.description,
          scope: lease.scope,
          enabled: true,
          enabledInOrg: true,
          referenceCount: 0,
          role: 'owner',
          canEdit: true,
          canDelete: true,
          canManageShares: true,
          updatedAt: lease.updatedAt,
        },
      ],
    })),
    create: vi.fn(),
    read: vi.fn(async (key: string) => (key === lease.key ? lease : pdp)),
    update: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    putReference: vi.fn(),
    deleteReference: vi.fn(),
    listShares: vi.fn(),
    putShare: vi.fn(),
    deleteShare: vi.fn(),
    setPreference: vi.fn(),
    setOrgEnabled: vi.fn(),
    listPins: vi.fn(async () => ({
      pins: [{ skillKey: pdp.key, pinnedByUserId: userId }],
    })),
    pin: vi.fn(async () => ({ projectId, skillKey: lease.key, pinned: true })),
    unpin: vi.fn(async () => ({ projectId, skillKey: pdp.key, pinned: false })),
    ...over,
  }) as SkillsApi;
const tree = (node: React.ReactNode) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {node}
  </QueryClientProvider>
);
const click = async (el: Element) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
const setInput = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};

it('renders approved pinned-skills copy, count, names and scopes, and unpins a row', async () => {
  const client = api({});
  const view = await render(
    tree(
      <MatterPinnedSkillsCard client={client} projectId={projectId} canWrite />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('uu-pdp-compliance'),
  );
  const heading = Array.from(view.container.querySelectorAll('h2')).find(
    (node) => node.textContent?.includes('Pinned skills'),
  );
  expect(heading?.textContent).toBe('Pinned skills');
  expect(view.container.querySelector('[data-sk-pins]')).not.toBeNull();
  expect(view.container.textContent).toContain(
    'Pinned skills appear first in chat for this matter.',
  );
  expect(view.container.textContent).toContain('1 / 8');
  expect(view.container.textContent).toContain('Built-in');
  await click(
    view.container.querySelector('[aria-label="Unpin uu-pdp-compliance"]')!,
  );
  await settleUntil(() => vi.mocked(client.unpin).mock.calls.length === 1);
  expect(client.unpin).toHaveBeenCalledWith(projectId, pdp.key);
  await view.unmount();
});

it('pins an accessible enabled skill and hides mutation controls for viewers', async () => {
  const client = api({});
  const view = await render(
    tree(
      <MatterPinnedSkillsCard client={client} projectId={projectId} canWrite />,
    ),
  );
  await settleUntil(
    () =>
      view.container.querySelector('input[aria-label="Pin a skill"]') !== null,
  );
  await setInput(
    view.container.querySelector(
      'input[aria-label="Pin a skill"]',
    ) as HTMLInputElement,
    'lease',
  );
  await settleUntil(() =>
    view.container.textContent!.includes('lease-termination-firm'),
  );
  await click(view.container.querySelector('[data-pin-option]')!);
  await click(
    [...view.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Pin skill',
    )!,
  );
  await settleUntil(() => vi.mocked(client.pin).mock.calls.length === 1);
  expect(client.pin).toHaveBeenCalledWith(projectId, lease.key);
  await view.unmount();

  const readonly = await render(
    tree(
      <MatterPinnedSkillsCard
        client={api({})}
        projectId={projectId}
        canWrite={false}
      />,
    ),
  );
  await settleUntil(() =>
    readonly.container.textContent!.includes('uu-pdp-compliance'),
  );
  expect(
    readonly.container.querySelector('input[aria-label="Pin a skill"]'),
  ).toBeNull();
  expect(
    readonly.container.querySelector('[aria-label="Unpin uu-pdp-compliance"]'),
  ).toBeNull();
  await readonly.unmount();
});
