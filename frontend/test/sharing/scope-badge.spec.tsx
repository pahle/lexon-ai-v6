import { expect, test } from 'vitest';
import { ScopeBadge } from '../../src/components/sharing/scope-badge';
import { render } from '../render';

const classTokens = (el: Element | null | undefined) =>
  (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

test.each([
  ['built_in', 'Built-in'],
  ['organization', 'Organization'],
  ['personal', 'Personal'],
] as const)('renders the %s scope label', async (scope, label) => {
  const view = await render(<ScopeBadge scope={scope} kind="workflow" />);
  const badge = view.container.querySelector('[data-slot="badge"]');
  expect(badge?.textContent).toBe(label);
  expect(badge?.getAttribute('data-variant')).toBe('outline');
  await view.unmount();
});

test('uses the workflow or skill automation marker selected by kind', async () => {
  const view = await render(
    <>
      <ScopeBadge scope="organization" kind="workflow" />
      <ScopeBadge scope="organization" kind="skill" />
    </>,
  );
  const badges = [...view.container.querySelectorAll('[data-slot="badge"]')];
  expect(badges).toHaveLength(2);
  expect(badges[0]?.getAttribute('data-wf-scope')).toBe('organization');
  expect(badges[0]?.hasAttribute('data-sk-scope')).toBe(false);
  expect(badges[1]?.getAttribute('data-sk-scope')).toBe('organization');
  expect(badges[1]?.hasAttribute('data-wf-scope')).toBe(false);
  await view.unmount();
});

test('workflow and skill kinds render the identical visual class list', async () => {
  const view = await render(
    <>
      <ScopeBadge scope="personal" kind="workflow" className="shrink-0" />
      <ScopeBadge scope="personal" kind="skill" className="shrink-0" />
    </>,
  );
  const [workflow, skill] = [
    ...view.container.querySelectorAll('[data-slot="badge"]'),
  ];
  expect(classTokens(workflow)).toEqual(classTokens(skill));
  expect(classTokens(workflow)).toEqual(
    expect.arrayContaining(['border-border', 'text-foreground', 'shrink-0']),
  );
  await view.unmount();
});
