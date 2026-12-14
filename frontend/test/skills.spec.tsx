import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  SkillDetail,
  SkillSummary,
  SkillsApi,
} from '../src/lib/skills-api';
import { SkillsPage } from '../src/components/skills/skills-page';
import { SkillDetailPage } from '../src/components/skills/skill-detail-page';
import { render, settle, settleUntil } from './render';

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/skills',
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({ key: encodeURIComponent(builtIn.key) }),
}));

const scope = { orgId: 'org-1', userId: 'owner-1', orgKind: 'team' as const };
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
const builtIn: SkillSummary = {
  ...custom,
  key: 'builtin:indonesian-statutory-citation',
  id: null,
  slug: 'indonesian-statutory-citation',
  name: 'indonesian-statutory-citation',
  description: 'Citation hierarchy and formats.',
  scope: 'built_in',
  referenceCount: 1,
  role: null,
  canEdit: false,
  canDelete: false,
  canManageShares: false,
};
const detailOf = (skill: SkillSummary): SkillDetail => ({
  key: skill.key,
  id: skill.id,
  scope: skill.scope,
  visibility: 'organization',
  name: skill.name,
  description: skill.description,
  license: null,
  compatibility: null,
  metadata: null,
  body: '# Skill body\n\nEstablish the legal issue first.',
  enabled: skill.enabled,
  enabledInOrg: skill.enabledInOrg,
  references: [
    { path: 'references/notes.md', content: '# Notes', sortOrder: 0 },
  ],
  shares: [],
  role: skill.role,
  canEdit: skill.canEdit,
  canDelete: skill.canDelete,
  canManageShares: skill.canManageShares,
  createdAt: now,
  updatedAt: now,
});
const api = (over: Partial<SkillsApi>): SkillsApi =>
  ({
    list: vi.fn(async () => ({ skills: [] })),
    create: vi.fn(async () => detailOf(custom)),
    read: vi.fn(async () => detailOf(custom)),
    update: vi.fn(async () => detailOf(custom)),
    remove: vi.fn(async () => undefined),
    duplicate: vi.fn(async () => detailOf(custom)),
    putReference: vi.fn(async () => detailOf(custom)),
    deleteReference: vi.fn(async () => detailOf(custom)),
    listShares: vi.fn(async () => ({ shares: [] })),
    putShare: vi.fn(async () => detailOf(custom)),
    deleteShare: vi.fn(async () => detailOf(custom)),
    setPreference: vi.fn(async () => ({
      skillKey: custom.key,
      enabled: false,
    })),
    setOrgEnabled: vi.fn(async () => detailOf(custom)),
    listPins: vi.fn(async () => ({ pins: [] })),
    pin: vi.fn(async () => ({})),
    unpin: vi.fn(async () => ({})),
    ...over,
  }) as SkillsApi;
function tree(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}
const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  );

it('Skills catalog renders approved copy, tabs, rows, scope badges, files, and enabled state', async () => {
  const view = await render(
    tree(
      <SkillsPage
        client={api({
          list: vi.fn(async () => ({ skills: [custom, builtIn] })),
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('lease-termination-firm'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Skills');
  expect(text).toContain(
    'Reusable legal expertise Lexon can load when it is relevant.',
  );
  expect(text).toContain('Built-in');
  expect(text).toContain('Organization');
  expect(text).toContain('Personal');
  expect(text).toContain('Files');
  expect(text).toContain('Enabled');
  expect(text).toContain('lease-termination-firm');
  expect(text).toContain('indonesian-statutory-citation');
  expect(button(view.container, 'New skill')).toBeDefined();
  await view.unmount();
});

it('Skills catalog scope tab selection reaches the API and empty state uses approved copy', async () => {
  const list = vi.fn(async () => ({ skills: [] }));
  nav.search = 'scope=personal';
  const view = await render(
    tree(<SkillsPage client={api({ list })} scope={scope} />),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('No skills here yet'),
  );
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ scope: 'personal' }),
    expect.anything(),
  );
  expect(view.container.textContent).toContain(
    'Duplicate a built-in skill or create your own',
  );
  nav.search = '';
  await view.unmount();
});

it('New skill dialog exposes visibility, exact-name guidance, and SKILL.md paste guidance', async () => {
  const view = await render(
    tree(<SkillsPage client={api({})} scope={scope} />),
  );
  await settle();
  await act(async () => button(view.container, 'New skill')!.click());
  await settle();
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain('New skill');
  expect(dialog.textContent).toContain('Personal');
  expect(dialog.textContent).toContain('Organization');
  expect(dialog.textContent).toContain(
    'Lowercase letters, numbers, and hyphens',
  );
  expect(dialog.textContent).toContain(
    'You can paste a complete SKILL.md with frontmatter',
  );
  expect(dialog.textContent).toContain(
    'Reference files are added after creation',
  );
  await view.unmount();
});

it('Built-in detail is read-only with duplicate and run actions, but no editor controls', async () => {
  const client = api({ read: vi.fn(async () => detailOf(builtIn)) });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={builtIn.key} />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('indonesian-statutory-citation'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Built-in');
  expect(text).toContain('read-only');
  expect(text).toContain('References');
  expect(text).toContain(
    'Loaded only when Lexon needs them, never inserted into every run.',
  );
  expect(button(view.container, 'Run in chat')).toBeDefined();
  expect(button(view.container, 'Duplicate')).toBeDefined();
  expect(button(view.container, 'Save')).toBeUndefined();
  expect(view.container.querySelector('textarea')).toBeNull();
  await view.unmount();
});

it('Owner detail shows the editor, reference rows, save, share, and delete actions', async () => {
  const client = api({ read: vi.fn(async () => detailOf(custom)) });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  expect(button(view.container, 'Save')).toBeDefined();
  expect(button(view.container, 'Run in chat')).toBeDefined();
  expect(button(view.container, 'Share')).toBeDefined();
  expect(button(view.container, 'Delete')).toBeDefined();
  expect(view.container.textContent).toContain('references/notes.md');
  expect(
    (view.container.querySelector('textarea') as HTMLTextAreaElement).value,
  ).toContain('Establish the legal issue');
  await view.unmount();
});

it('Run in chat navigates with the encoded skill key', async () => {
  nav.push.mockClear();
  const client = api({ read: vi.fn(async () => detailOf(custom)) });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Run in chat')!.click());
  await settle();
  expect(nav.push).toHaveBeenCalledWith(
    `/chat/new?skillKey=${encodeURIComponent(custom.key)}`,
  );
  await view.unmount();
});

const setControlValue = async (
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) => {
  await act(async () => {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};

it('owner can edit an existing reference through the canonical path without re-prefixing it', async () => {
  const putReference = vi.fn(async () => detailOf(custom));
  const client = api({
    read: vi.fn(async () => detailOf(custom)),
    putReference,
  });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('references/notes.md'),
  );
  await act(async () => button(view.container, 'Edit reference')!.click());
  await settle();
  const textarea = document.body.querySelector(
    '[data-skill-reference-editor] textarea',
  ) as HTMLTextAreaElement;
  expect(textarea.value).toContain('# Notes');
  await setControlValue(textarea, '# Updated notes');
  await act(async () =>
    [...document.body.querySelectorAll('button')]
      .find((b) => b.textContent === 'Save reference')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(() => putReference.mock.calls.length === 1);
  expect(putReference).toHaveBeenCalledWith(
    custom.key,
    expect.objectContaining({
      path: 'references/notes.md',
      content: '# Updated notes',
    }),
  );
  await view.unmount();
});

it('owner can add and delete references with traversal-safe canonical paths', async () => {
  const putReference = vi.fn(async () => detailOf(custom));
  const deleteReference = vi.fn(async () => detailOf(custom));
  const client = api({
    read: vi.fn(async () => detailOf(custom)),
    putReference,
    deleteReference,
  });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('references/notes.md'),
  );
  await act(async () => button(view.container, 'Add reference')!.click());
  await settle();
  const editor = document.body.querySelector('[data-skill-reference-editor]')!;
  await setControlValue(
    editor.querySelector('input') as HTMLInputElement,
    'lease-checklist.md',
  );
  await setControlValue(
    editor.querySelector('textarea') as HTMLTextAreaElement,
    '# Checklist',
  );
  await act(async () =>
    [...editor.querySelectorAll('button')]
      .find((b) => b.textContent === 'Save reference')!
      .click(),
  );
  await settleUntil(() => putReference.mock.calls.length === 1);
  expect(putReference).toHaveBeenCalledWith(
    custom.key,
    expect.objectContaining({
      path: 'references/lease-checklist.md',
      content: '# Checklist',
    }),
  );
  await act(async () => button(view.container, 'Delete reference')!.click());
  await settle();
  await act(async () =>
    [...document.body.querySelectorAll('[role="alertdialog"] button')]
      .find((b) => b.textContent?.includes('Delete reference'))!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(() => deleteReference.mock.calls.length === 1);
  expect(deleteReference).toHaveBeenCalledWith(
    custom.key,
    'references/notes.md',
  );
  await view.unmount();
});

it('share dialog saves visibility and per-member role add/update/remove through the skills endpoints', async () => {
  const member = {
    userId: '00000000-0000-4000-8000-000000000777',
    email: 'editor@example.com',
    name: 'Editor Example',
    role: 'member' as const,
    version: 1 as const,
  };
  const update = vi.fn(async () => detailOf(custom));
  const putShare = vi.fn(async () => detailOf(custom));
  const deleteShare = vi.fn(async () => detailOf(custom));
  const client = api({
    read: vi.fn(async () => ({
      ...detailOf(custom),
      visibility: 'private' as const,
    })),
    update,
    putShare,
    deleteShare,
    listShares: vi.fn(async () => ({
      shares: [
        {
          userId: '00000000-0000-4000-8000-000000000888',
          role: 'viewer' as const,
        },
      ],
    })),
  });
  const searchMembers = vi.fn(async (_q: string, _signal?: AbortSignal) => [
    member,
  ]);
  const view = await render(
    tree(
      <SkillDetailPage
        client={client}
        scope={scope}
        skillKey={custom.key}
        searchMembers={searchMembers}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Share')!.click());
  await settleUntil(() =>
    document.body.textContent!.includes('Share “lease-termination-firm”'),
  );
  const dialog = document.body.querySelector('[role="dialog"]')!;
  await act(async () =>
    [...dialog.querySelectorAll('[role="radio"]')]
      .find((el) => el.textContent?.includes('Organization'))!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(() => searchMembers.mock.calls.length > 0);
  await setControlValue(
    dialog.querySelector('input[aria-label="Add people"]') as HTMLInputElement,
    'editor',
  );
  await settleUntil(() => dialog.textContent!.includes('editor@example.com'));
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Editor Example'))!
      .click(),
  );
  await settle();
  const role = dialog.querySelector(
    'select[aria-label="Role for Editor Example"]',
  ) as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value',
    )!.set!.call(role, 'editor');
    role.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find(
        (b) =>
          b.getAttribute('aria-label') ===
          'Remove 00000000-0000-4000-8000-000000000888',
      )
      ?.click(),
  );
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Save sharing')!
      .click(),
  );
  await settleUntil(() => putShare.mock.calls.length === 1);
  expect(update).toHaveBeenCalledWith(custom.key, {
    visibility: 'organization',
  });
  expect(putShare).toHaveBeenCalledWith(custom.key, {
    userId: member.userId,
    role: 'editor',
  });
  expect(deleteShare).toHaveBeenCalledWith(
    custom.key,
    '00000000-0000-4000-8000-000000000888',
  );
  await view.unmount();
});
