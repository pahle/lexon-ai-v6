import { act } from 'react';
import axe from 'axe-core';
import { expect, it } from 'vitest';
import { SkillActivityRow } from '../src/components/chat/skill-activity';
import { render, settle } from './render';

const operationId = '55555555-5555-4555-8555-555555555555';
const load = {
  operationId,
  v: 1 as const,
  skillName: 'lease-termination-firm',
  scope: 'organization' as const,
  errorKind: null,
  state: 'done' as const,
};
const reference = {
  operationId,
  v: 1 as const,
  skillName: 'lease-termination-firm',
  path: 'references/termination-checklist.md',
  errorKind: null,
  state: 'done' as const,
};
const click = async (element: Element) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
};

it('renders compact approved skill activity copy and expands metadata-only detail', async () => {
  const view = await render(
    <div>
      <SkillActivityRow data={load} reference={false} />
      <SkillActivityRow data={reference} reference />
    </div>,
  );
  expect(view.container.textContent).toContain(
    'Loaded skill: lease-termination-firm',
  );
  expect(view.container.textContent).toContain(
    'Read reference: termination-checklist.md',
  );
  const row = view.container.querySelector('[data-skill-activity]')!;
  expect(row.getAttribute('aria-expanded')).toBe('false');
  await click(row);
  expect(row.getAttribute('aria-expanded')).toBe('true');
  const detail = view.container.querySelector('[data-skill-activity-detail]')!;
  expect(detail.textContent).toContain('Name');
  expect(detail.textContent).toContain('lease-termination-firm');
  expect(detail.textContent).toContain('Scope');
  expect(detail.textContent).toContain('Organization');
  expect(detail.textContent).toContain('Result');
  expect(detail.textContent).toContain('Loaded once for this run');
  expect(detail.textContent).not.toContain('# Lease termination');
  await view.unmount();
});

it('expands reference metadata without exposing reference content', async () => {
  const view = await render(<SkillActivityRow data={reference} reference />);
  await click(view.container.querySelector('[data-skill-activity]')!);
  const detail = view.container.querySelector('[data-skill-activity-detail]')!;
  expect(detail.textContent).toContain('Path');
  expect(detail.textContent).toContain('references/termination-checklist.md');
  expect(detail.textContent).toContain('Skill');
  expect(detail.textContent).toContain('lease-termination-firm');
  expect(detail.textContent).toContain('Loaded once for this run');
  expect(detail.textContent).not.toContain('Ensure the tenant receives');
  await view.unmount();
});

it('passes axe wcag22aa collapsed and expanded in light and dark themes', async () => {
  for (const theme of ['light', 'dark']) {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await render(
      <div>
        <SkillActivityRow data={load} reference={false} />
        <SkillActivityRow data={reference} reference defaultOpen />
      </div>,
    );
    for (const target of [view.container]) {
      const results = await axe.run(target, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag22aa'] },
      });
      expect(
        results.violations.map((violation) => violation.id),
        `${theme} skill activity`,
      ).toEqual([]);
    }
    await view.unmount();
  }
  document.documentElement.classList.remove('dark');
});
