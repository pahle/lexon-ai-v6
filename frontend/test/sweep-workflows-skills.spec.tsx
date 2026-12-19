import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkflowDetail, WorkflowSummary } from '@lexon/contracts';
import type {
  SkillDetail,
  SkillSummary,
  SkillsApi,
} from '../src/lib/skills-api';
import type { WorkflowsApi } from '../src/lib/workflows-api';
import { SkillsPage } from '../src/components/skills/skills-page';
import { SkillDetailPage } from '../src/components/skills/skill-detail-page';
import { WorkflowsPage } from '../src/components/workflows/workflows-page';
import { WorkflowDetailPage } from '../src/components/workflows/workflow-detail-page';
import { render, settle, settleUntil } from './render';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => '/skills',
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({}),
}));

const scope = { orgId: 'org-1', userId: 'owner-1', orgKind: 'team' as const };
const now = '2026-12-14T10:00:00.000Z';

function tree(
  node: React.ReactNode,
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  }),
) {
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}
const button = (el: HTMLElement | Document, label: string) =>
  [...el.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  );

const workflow: WorkflowSummary = {
  id: '00000000-0000-4000-8000-000000000201',
  slug: 'somasi-dispute-posture',
  scope: 'organization',
  visibility: 'organization',
  title: 'Somasi & Dispute Posture Analysis — firm positions',
  description:
    'Analyze dispute posture, evidence strength, and resolution paths before answering a demand letter.',
  practiceArea: 'litigation',
  jurisdictions: ['Indonesia'],
  language: 'English',
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  updatedAt: now,
};
const workflowDetailOf = (w: WorkflowSummary): WorkflowDetail => ({
  ...w,
  instructions: '# Steps\n\nReview the evidence first.',
  createdAt: now,
});
const workflowsApi = (over: Partial<WorkflowsApi>): WorkflowsApi =>
  ({
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    create: vi.fn(async () => workflowDetailOf(workflow)),
    read: vi.fn(async () => workflowDetailOf(workflow)),
    update: vi.fn(async () => workflowDetailOf(workflow)),
    remove: vi.fn(async () => undefined),
    duplicate: vi.fn(async () => workflowDetailOf(workflow)),
    listShares: vi.fn(async () => ({ visibility: 'private', shares: [] })),
    putShares: vi.fn(async () => ({ visibility: 'private', shares: [] })),
    ...over,
  }) as WorkflowsApi;
const mattersApiStub = { searchMembers: vi.fn(async () => []) } as never;

const skill: SkillSummary = {
  key: 'custom:00000000-0000-4000-8000-000000000201',
  id: '00000000-0000-4000-8000-000000000201',
  slug: 'lease-termination-firm',
  name: 'lease-termination-firm',
  description:
    'Commercial lease termination analysis using the firm somasi-first position.',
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
const builtInSkill: SkillSummary = {
  ...skill,
  key: 'builtin:indonesian-statutory-citation',
  id: null,
  slug: 'indonesian-statutory-citation',
  name: 'indonesian-statutory-citation',
  description: 'Citation hierarchy and formats.',
  scope: 'built_in',
  role: null,
  canEdit: false,
  canDelete: false,
  canManageShares: false,
};
const skillDetailOf = (s: SkillSummary): SkillDetail => ({
  key: s.key,
  id: s.id,
  scope: s.scope,
  visibility: 'organization',
  name: s.name,
  description: s.description,
  license: null,
  compatibility: null,
  metadata: null,
  body: '# Skill body\n\nEstablish the legal issue first.',
  enabled: s.enabled,
  enabledInOrg: s.enabledInOrg,
  references: [],
  shares: [],
  role: s.role,
  canEdit: s.canEdit,
  canDelete: s.canDelete,
  canManageShares: s.canManageShares,
  createdAt: now,
  updatedAt: now,
});
const skillsApi = (over: Partial<SkillsApi>): SkillsApi =>
  ({
    list: vi.fn(async () => ({ skills: [] })),
    create: vi.fn(async () => skillDetailOf(skill)),
    read: vi.fn(async () => skillDetailOf(skill)),
    update: vi.fn(async () => skillDetailOf(skill)),
    remove: vi.fn(async () => undefined),
    duplicate: vi.fn(async () => skillDetailOf(skill)),
    putReference: vi.fn(async () => skillDetailOf(skill)),
    deleteReference: vi.fn(async () => skillDetailOf(skill)),
    listShares: vi.fn(async () => ({ shares: [] })),
    putShare: vi.fn(async () => skillDetailOf(skill)),
    deleteShare: vi.fn(async () => skillDetailOf(skill)),
    setPreference: vi.fn(async () => ({ skillKey: skill.key, enabled: false })),
    setOrgEnabled: vi.fn(async () => skillDetailOf(skill)),
    listPins: vi.fn(async () => ({ pins: [] })),
    pin: vi.fn(async () => ({})),
    unpin: vi.fn(async () => ({})),
    ...over,
  }) as SkillsApi;

it('workflow catalog uses an honest loaded-count footer instead of fake pagination', async () => {
  const client = workflowsApi({
    list: vi.fn(async () => ({ items: [workflow], nextCursor: null })),
  });
  const view = await render(
    tree(<WorkflowsPage client={client} scope={scope} />),
  );
  await settleUntil(() => view.container.textContent!.includes(workflow.title));
  expect(view.container.textContent).toContain('1 workflow loaded');
  expect(view.container.textContent).toContain('All workflows loaded');
  expect(view.container.textContent).not.toContain('Page 1 of');
  await view.unmount();
});

it('workflow detail load failure offers retry without claiming the record is missing', async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(workflowDetailOf(workflow));
  const view = await render(
    tree(
      <WorkflowDetailPage
        client={workflowsApi({ read })}
        mattersClient={mattersApiStub}
        scope={scope}
        workflowId={workflow.id}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('We could not load this workflow.'),
  );
  expect(view.container.textContent).not.toContain('does not exist');
  await act(async () => button(view.container, 'Try again')!.click());
  await settleUntil(() => view.container.textContent!.includes(workflow.title));
  expect(read).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('workflow editor exposes a persistent save status after a successful save', async () => {
  const update = vi.fn(async () => workflowDetailOf(workflow));
  const view = await render(
    tree(
      <WorkflowDetailPage
        client={workflowsApi({ update })}
        mattersClient={mattersApiStub}
        scope={scope}
        workflowId={workflow.id}
      />,
    ),
  );
  await settleUntil(() => view.container.querySelector('textarea') !== null);
  await act(async () => button(view.container, 'Save')!.click());
  await settleUntil(() =>
    view.container.textContent!.includes('All changes saved'),
  );
  expect(
    view.container.querySelector('[role="status"]')?.textContent,
  ).toContain('All changes saved');
  await view.unmount();
});

it('skills catalog uses human-readable names, explanatory descriptions, and an explicit complete count', async () => {
  const view = await render(
    tree(
      <SkillsPage
        client={skillsApi({
          list: vi.fn(async () => ({ skills: [skill, builtInSkill] })),
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  expect(view.container.textContent).toContain('Indonesian statutory citation');
  expect(view.container.textContent).toContain(
    'Commercial lease termination analysis using the firm somasi-first position.',
  );
  expect(view.container.textContent).toContain('2 skills loaded');
  expect(view.container.textContent).toContain('All skills loaded');
  await view.unmount();
});

it('skill preference switches lock while saving and report failure next to the control', async () => {
  let rejectSave: (reason?: unknown) => void = () => undefined;
  const setPreference = vi.fn(
    () =>
      new Promise<{ skillKey: string; enabled: boolean }>(
        (_resolve, reject) => {
          rejectSave = reject;
        },
      ),
  );
  const view = await render(
    tree(
      <SkillsPage
        client={skillsApi({
          list: vi.fn(async () => ({ skills: [skill] })),
          setPreference,
        })}
        scope={scope}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  const control = view.container.querySelector(
    '[aria-label="Enable Lease termination firm"]',
  ) as HTMLElement;
  expect(control).not.toBeNull();
  await act(async () => control.click());
  await settle();
  expect(control.getAttribute('aria-disabled')).toBe('true');
  await act(async () => rejectSave(new Error('offline')));
  await settleUntil(() =>
    view.container.textContent!.includes('Preference not saved. Try again.'),
  );
  expect(control.getAttribute('aria-disabled')).not.toBe('true');
  await view.unmount();
});

it('skill detail uses the human name as title and demotes the machine name to metadata', async () => {
  const view = await render(
    tree(
      <SkillDetailPage
        client={skillsApi({})}
        scope={scope}
        skillKey={skill.key}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  const heading = view.container.querySelector('h1')!;
  expect(heading.textContent).toBe('Lease termination firm');
  expect(view.container.textContent).toContain('Skill key');
  expect(
    (
      view.container.querySelector(
        '[aria-label="Skill key"]',
      ) as HTMLInputElement
    ).value,
  ).toBe('lease-termination-firm');
  await view.unmount();
});

it('skill detail load failure offers retry with stable product copy', async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(skillDetailOf(skill));
  const view = await render(
    tree(
      <SkillDetailPage
        client={skillsApi({ read })}
        scope={scope}
        skillKey={skill.key}
      />,
    ),
  );
  await settleUntil(() =>
    view.container.textContent!.includes('We could not load this skill.'),
  );
  await act(async () => button(view.container, 'Try again')!.click());
  await settleUntil(() =>
    view.container.textContent!.includes('Lease termination firm'),
  );
  expect(read).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('new workflow and skill scope choices use the radio-group primitive', async () => {
  const workflows = await render(
    tree(<WorkflowsPage client={workflowsApi({})} scope={scope} />),
  );
  await settle();
  await act(async () => button(workflows.container, 'New workflow')!.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(
    document.body.querySelector('[role="dialog"] [data-slot="radio-group"]'),
  ).not.toBeNull();
  await act(async () =>
    document.body
      .querySelector('[role="dialog"] [data-slot="dialog-close"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await workflows.unmount();

  const skills = await render(
    tree(<SkillsPage client={skillsApi({})} scope={scope} />),
  );
  await settle();
  await act(async () => button(skills.container, 'New skill')!.click());
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(
    document.body.querySelector('[role="dialog"] [data-slot="radio-group"]'),
  ).not.toBeNull();
  await skills.unmount();
});
