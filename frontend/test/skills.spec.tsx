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
    view.container.textContent!.includes('Lease termination firm'),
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
  expect(text).toContain('Lease termination firm');
  expect(text).toContain('Indonesian statutory citation');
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
    view.container.textContent!.includes('Indonesian statutory citation'),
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
    (view.container.querySelector('#skill-body') as HTMLTextAreaElement).value,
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
          email: 'viewer@example.test',
          displayName: 'Viewer',
          role: 'viewer' as const,
        },
      ],
    })),
  });
  const searchMembers = vi.fn(async () => [member]);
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
    document.body.textContent!.includes('Share “Lease termination firm”'),
  );
  const dialog = document.body.querySelector('[role="dialog"]')!;
  await act(async () =>
    dialog
      .querySelector('[role="radio"][aria-label="Organization"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await settleUntil(() => update.mock.calls.length > 0);
  expect(update).toHaveBeenCalledWith(custom.key, {
    visibility: 'organization',
  });
  await setControlValue(
    dialog.querySelector(
      'input[aria-label="Add people by name or email"]',
    ) as HTMLInputElement,
    'editor',
  );
  await settleUntil(() => searchMembers.mock.calls.length > 0);
  await settleUntil(() => dialog.textContent!.includes('editor@example.com'));
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Editor Example'))!
      .click(),
  );
  await settleUntil(
    () =>
      dialog.querySelector(
        '[data-add-row] [aria-label="Role for Editor Example"]',
      ) !== null,
  );
  await act(async () =>
    (
      dialog.querySelector(
        '[data-add-row] [aria-label="Role for Editor Example"]',
      ) as HTMLElement
    ).click(),
  );
  await settle();
  await act(async () =>
    (
      [...document.body.querySelectorAll('[role="option"]')].find(
        (option) => option.textContent === 'Editor',
      ) as HTMLElement
    ).click(),
  );
  await settle();
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Add'))!
      .click(),
  );
  await settleUntil(() => putShare.mock.calls.length === 1);
  expect(putShare).toHaveBeenCalledWith(custom.key, {
    userId: member.userId,
    role: 'editor',
  });
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.getAttribute('aria-label') === 'Remove Viewer')
      ?.click(),
  );
  await settleUntil(() => deleteShare.mock.calls.length === 1);
  expect(deleteShare).toHaveBeenCalledWith(
    custom.key,
    '00000000-0000-4000-8000-000000000888',
  );
  await view.unmount();
});

it('owner detail edits frontmatter fields and saves them with the Markdown body', async () => {
  const update = vi.fn(async () => detailOf(custom));
  const client = api({
    read: vi.fn(async () => ({
      ...detailOf(custom),
      license: 'Firm confidential',
      compatibility: 'Lexon workspace',
      metadata: { practice_area: 'commercial-property' },
    })),
    update,
  });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  const nameInput = view.container.querySelector(
    'input[aria-label="Skill key"]',
  ) as HTMLInputElement;
  expect(nameInput).not.toBeNull();
  expect(nameInput.disabled).toBe(true);
  expect(nameInput.value).toBe('lease-termination-firm');
  const descriptionInput = view.container.querySelector(
    'input[aria-label="Skill description"]',
  ) as HTMLInputElement;
  expect(descriptionInput.value).toBe('Commercial lease termination analysis.');
  expect(
    (
      view.container.querySelector(
        'input[aria-label="License"]',
      ) as HTMLInputElement
    ).value,
  ).toBe('Firm confidential');
  expect(
    (
      view.container.querySelector(
        'input[aria-label="Compatibility"]',
      ) as HTMLInputElement
    ).value,
  ).toBe('Lexon workspace');
  expect(
    (
      view.container.querySelector(
        'textarea[aria-label="Metadata"]',
      ) as HTMLTextAreaElement
    ).value,
  ).toContain('practice_area: commercial-property');
  expect(view.container.textContent).toContain('Visibility');
  expect(view.container.textContent).toContain('Organization');
  expect(view.container.textContent).toContain('allowed-tools is ignored');

  await setControlValue(
    descriptionInput,
    'Updated lease termination analysis.',
  );
  await setControlValue(
    view.container.querySelector(
      'input[aria-label="License"]',
    ) as HTMLInputElement,
    'Updated license',
  );
  await act(async () => button(view.container, 'Save')!.click());
  await settleUntil(() => update.mock.calls.length === 1);
  expect(update).toHaveBeenCalledWith(
    custom.key,
    expect.objectContaining({
      description: 'Updated lease termination analysis.',
      license: 'Updated license',
      compatibility: 'Lexon workspace',
      metadata: { practice_area: 'commercial-property' },
      body: expect.stringContaining('Establish the legal issue'),
    }),
  );
  expect(update).toHaveBeenCalledWith(
    custom.key,
    expect.not.objectContaining({ name: expect.anything() }),
  );
  await view.unmount();
});

it('raw SKILL.md mode previews frontmatter and saves a pasted complete skill after validation', async () => {
  const update = vi.fn(async () => detailOf(custom));
  const client = api({ update });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Raw SKILL.md')!.click());
  await settle();
  const raw = view.container.querySelector(
    'textarea[aria-label="Raw SKILL.md"]',
  ) as HTMLTextAreaElement;
  expect(raw).not.toBeNull();
  expect(raw.value).toContain('---');
  expect(raw.value).toContain('name: "lease-termination-firm"');
  expect(raw.value).toContain(
    'description: "Commercial lease termination analysis."',
  );
  expect(raw.value).toContain('Establish the legal issue first.');
  const pasted = `---
name: "lease-termination-firm"
description: "Raw updated description"
license: "Raw license"
metadata:
  practice_area: "commercial-property"
---

# Raw body

Establish the raw issue first.`;
  await setControlValue(raw, pasted);
  await act(async () => button(view.container, 'Save')!.click());
  await settleUntil(() => update.mock.calls.length === 1);
  expect(update).toHaveBeenCalledWith(custom.key, {
    description: 'Raw updated description',
    license: 'Raw license',
    compatibility: null,
    metadata: { practice_area: 'commercial-property' },
    body: '# Raw body\n\nEstablish the raw issue first.',
  });
  await view.unmount();
});

it('raw SKILL.md mode rejects a changed immutable name and malformed frontmatter before the API', async () => {
  const update = vi.fn(async () => detailOf(custom));
  const client = api({ update });
  const view = await render(
    tree(
      <SkillDetailPage client={client} scope={scope} skillKey={custom.key} />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Raw SKILL.md')!.click());
  await settle();
  const raw = view.container.querySelector(
    'textarea[aria-label="Raw SKILL.md"]',
  ) as HTMLTextAreaElement;
  await setControlValue(
    raw,
    raw.value.replace('lease-termination-firm', 'different-name'),
  );
  await act(async () => button(view.container, 'Save')!.click());
  await settle();
  expect(update).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain(
    'The skill name cannot be changed after creation.',
  );
  await setControlValue(raw, '---\nname: bad\n');
  await act(async () => button(view.container, 'Save')!.click());
  await settle();
  expect(update).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain('frontmatter');
  await view.unmount();
});

it('new skill paste of a complete SKILL.md imports frontmatter and strips it from the body', async () => {
  const create = vi.fn(async () => detailOf(custom));
  const client = api({ create });
  const view = await render(tree(<SkillsPage client={client} scope={scope} />));
  await settle();
  await act(async () => button(view.container, 'New skill')!.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  const dialog = document.body.querySelector('[role="dialog"]')!;
  const bodyInput = dialog.querySelector('textarea') as HTMLTextAreaElement;
  await setControlValue(
    bodyInput,
    `---
name: "lease-termination-firm"
description: "Imported description"
license: "Firm confidential"
compatibility: "Lexon workspace"
metadata:
  practice_area: "commercial-property"
allowed-tools: "ignored dangerous value"
---

# Imported body

Establish the imported issue first.`,
  );
  const nameInput = dialog.querySelector(
    'input[placeholder="lease-termination-firm"]',
  ) as HTMLInputElement;
  expect(nameInput.value).toBe('lease-termination-firm');
  expect(bodyInput.value).toBe(
    '# Imported body\n\nEstablish the imported issue first.',
  );
  await act(async () =>
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Create skill')!
      .click(),
  );
  await settleUntil(() => create.mock.calls.length === 1);
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: 'personal',
      visibility: 'private',
      name: 'lease-termination-firm',
      description: 'Imported description',
      license: 'Firm confidential',
      compatibility: 'Lexon workspace',
      metadata: { practice_area: 'commercial-property' },
      body: '# Imported body\n\nEstablish the imported issue first.',
    }),
  );
  expect(create).toHaveBeenCalledWith(
    expect.not.objectContaining({ allowedTools: expect.anything() }),
  );
  await view.unmount();
});
