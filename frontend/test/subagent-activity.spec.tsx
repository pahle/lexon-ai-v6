import axe from 'axe-core';
import { act } from 'react';
import { expect, it } from 'vitest';
import type {
  SubagentMessageActivityData,
  SubagentStreamData,
} from '@lexon/contracts';
import {
  mergeSubagentActivities,
  SubagentActivityGroup,
} from '../src/components/chat/subagent-activity';
import { render, settle } from './render';

const parentRunId = '66666666-6666-4666-8666-666666666666';
const operationId = '44444444-4444-4444-8444-444444444444';

function canonical(
  index: number,
  overrides: Partial<SubagentMessageActivityData> = {},
): SubagentMessageActivityData {
  return {
    v: 1,
    delegationId: `33333333-3333-4333-8${String(index).padStart(3, '0')}-333333333333`,
    operationId,
    childRunId: `55555555-5555-4555-8${String(index).padStart(3, '0')}-555555555555`,
    parentRunId,
    title: `Compare clause ${index}`,
    effort: 'standard',
    model: 'openai/gpt-6-luna',
    status: 'completed',
    activity: 'Completed',
    stepCount: 14,
    durationMs: 4200,
    outcomeSummary: 'Completed in 14 steps',
    task: `Read the selected agreements and compare clause ${index}.`,
    brief: `**Clause ${index}:** the termination positions differ materially.\n\n- First supported finding\n- Second supported finding`,
    documentIds: null,
    ...overrides,
  };
}

function live(
  index: number,
  overrides: Partial<SubagentStreamData> = {},
): SubagentStreamData {
  return {
    v: 1,
    delegationId: `77777777-7777-4777-8${String(index).padStart(3, '0')}-777777777777`,
    operationId,
    childRunId: `88888888-8888-4888-8${String(index).padStart(3, '0')}-888888888888`,
    parentRunId,
    title: `Research item ${index}`,
    effort: 'standard',
    model: 'openai/gpt-6-luna',
    status: 'running',
    activity: 'Searching documents…',
    stepCount: 3 + index,
    outcomeSummary: null,
    ...overrides,
  };
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

it('renders the approved parallel running group with running and queued counts, efforts, and step ceilings', async () => {
  const activities = [
    live(1, { title: 'Extract termination rights', stepCount: 4 }),
    live(2, { title: 'Extract liability caps', stepCount: 5 }),
    live(3, { title: 'Check indemnity carve-outs', stepCount: 6 }),
    live(4, { title: 'Check governing law', stepCount: 7 }),
    live(5, {
      title: 'Summarize payment risk',
      status: 'queued',
      activity: 'Starting',
      stepCount: 0,
    }),
    live(6, {
      title: 'Compare dispute paths',
      status: 'queued',
      activity: 'Starting',
      stepCount: 0,
    }),
  ];
  const view = await render(<SubagentActivityGroup activities={activities} />);
  expect(view.container.textContent).toContain(
    'Started 6 subagents — 4 running, 2 queued',
  );
  const rows = view.container.querySelectorAll('[data-subagent-row]');
  expect(rows).toHaveLength(6);
  expect(rows[0]?.textContent).toContain(
    'Extract termination rights · Standard · step 4 of 20',
  );
  expect(rows[4]?.textContent).toContain(
    'Summarize payment risk · Standard · queued',
  );
  expect(rows[0]?.getAttribute('aria-live')).toBe('polite');
  // Active r29 rows shimmer/plainly present the whole status line; only
  // terminal outcomes receive foreground emphasis.
  expect(rows[0]?.querySelector('b,strong')).toBeNull();
  expect(rows[4]?.querySelector('b,strong')).toBeNull();
  await view.unmount();
});

it('renders completed rows collapsed and expands the first row through a semantic disclosure', async () => {
  const first = canonical(1, { title: 'Compare termination clauses' });
  const second = canonical(2, {
    title: 'Compare liability caps',
    stepCount: 11,
    outcomeSummary: 'Completed in 11 steps',
  });
  const view = await render(
    <SubagentActivityGroup activities={[first, second]} />,
  );
  expect(view.container.textContent).toContain('2 subagents finished');
  const rows = view.container.querySelectorAll('[data-subagent-row]');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain(
    'Compare termination clauses · Standard · completed in 14 steps',
  );
  expect(rows[0]?.tagName).toBe('BUTTON');
  expect(rows[0]?.getAttribute('aria-expanded')).toBe('false');
  await click(rows[0]!);
  expect(rows[0]?.getAttribute('aria-expanded')).toBe('true');
  const detail = view.container.querySelector('[data-subagent-detail]');
  expect(detail).toBeTruthy();
  expect(detail?.textContent).toContain('Task');
  expect(detail?.textContent).toContain(first.task);
  expect(detail?.textContent).toContain('Progress');
  expect(detail?.textContent).toContain('Standard · 20 step ceiling');
  expect(detail?.textContent).toContain('Completed in 14 steps');
  expect(detail?.textContent).toContain('Returned brief');
  expect(detail?.querySelector('strong')?.textContent).toContain('Clause 1:');
  expect(detail?.querySelectorAll('li')).toHaveLength(2);
  expect(rows[1]?.getAttribute('aria-expanded')).toBe('false');
  await view.unmount();
});

it('renders a persisted terminal activity summary in the expanded progress detail', async () => {
  const summarized = {
    ...canonical(1, { title: 'Compare termination clauses' }),
    activitySummary: 'Searched documents, read 9 chunks, wrote the brief',
  } as SubagentMessageActivityData;
  const view = await render(
    <SubagentActivityGroup activities={[summarized]} />,
  );
  await click(view.container.querySelector('[data-subagent-row]')!);
  const detail = view.container.querySelector('[data-subagent-detail]');
  expect(detail?.textContent).toContain(
    'Searched documents, read 9 chunks, wrote the brief',
  );
  await view.unmount();
});

it('renders a partial brief with the exact approved incomplete copy and Markdown brief', async () => {
  const partial = canonical(1, {
    title: 'Compare termination clauses',
    status: 'incomplete',
    activity: 'Stopped at its limit',
    stepCount: 20,
    outcomeSummary: 'Stopped at the step limit after 20 steps',
    brief: '**Incomplete:** the survival clauses were not fully compared.',
  });
  const view = await render(<SubagentActivityGroup activities={[partial]} />);
  expect(view.container.textContent).toContain(
    '1 subagent stopped at its limit',
  );
  const row = view.container.querySelector('[data-subagent-row]')!;
  expect(row.textContent).toContain(
    'Compare termination clauses · Standard · stopped at its limit · partial brief',
  );
  expect(row.textContent).toContain('partial brief');
  await click(row);
  const detail = view.container.querySelector('[data-subagent-detail]')!;
  expect(detail.textContent).toContain(
    'Stopped at the step limit after 20 steps',
  );
  expect(detail.querySelector('strong')?.textContent).toContain('Incomplete:');
  await view.unmount();
});

it.each([
  ['failed', 'couldn’t finish', '1 subagent couldn’t finish'] as const,
  ['cancelled', 'stopped', '1 subagent stopped'] as const,
  ['refused', 'couldn’t finish', '1 subagent couldn’t finish'] as const,
])(
  'renders the %s outcome as explicit text, not color alone',
  async (status, rowCopy, headerCopy) => {
    const activity = canonical(1, {
      status,
      activity:
        status === 'failed'
          ? "Couldn't finish"
          : status === 'cancelled'
            ? 'Stopped'
            : null,
      brief: '',
      outcomeSummary: null,
    });
    const view = await render(
      <SubagentActivityGroup activities={[activity]} />,
    );
    expect(view.container.textContent).toContain(headerCopy);
    const row = view.container.querySelector('[data-subagent-row]')!;
    expect(row.textContent).toContain(rowCopy);
    if (status === 'cancelled')
      expect(row.className).not.toContain('text-(--lexon-red-text)');
    else expect(row.className).toContain('text-(--lexon-red-text)');
    expect(row.querySelector('svg')).toBeTruthy();
    await view.unmount();
  },
);

it('keeps active live rows as non-interactive metadata-only status lines', async () => {
  const activity = live(1, {
    title: 'Compare hostile clauses',
    activity: 'Reading documents…',
    stepCount: 9,
  });
  const view = await render(<SubagentActivityGroup activities={[activity]} />);
  const row = view.container.querySelector('[data-subagent-row]')!;
  expect(row.tagName).toBe('SPAN');
  expect(row.getAttribute('aria-expanded')).toBeNull();
  expect(row.textContent).toContain('step 9 of 20');
  expect(row.textContent).not.toContain('Returned brief');
  expect(row.textContent).not.toContain('Task');
  await click(row);
  expect(view.container.querySelector('[data-subagent-detail]')).toBeNull();
  expect(JSON.stringify(activity)).not.toContain('RAW CHILD PROMPT');
  expect(JSON.stringify(activity)).not.toContain('RAW TOOL RESULT');
  await view.unmount();
});

it('merges repeated live frames by delegation id and lets canonical hydration replace them without changing first-seen order', () => {
  const firstLive = live(1, { title: 'First', stepCount: 2 });
  const secondLive = live(2, { title: 'Second', stepCount: 4 });
  const firstAdvanced = live(1, { title: 'First', stepCount: 7 });
  const firstCanonical = canonical(1, {
    delegationId: firstLive.delegationId,
    title: 'First',
    status: 'completed',
  });
  const merged = mergeSubagentActivities([
    { type: 'data', name: 'subagent', data: firstLive },
    { type: 'data', name: 'subagent', data: secondLive },
    { type: 'data', name: 'subagent', data: firstAdvanced },
    { type: 'data', name: 'subagent', data: firstCanonical },
  ]);
  expect(merged.map((activity) => activity.delegationId)).toEqual([
    firstLive.delegationId,
    secondLive.delegationId,
  ]);
  expect(merged[0]).toMatchObject({
    status: 'completed',
    task: firstCanonical.task,
    brief: firstCanonical.brief,
  });
  expect(merged[1]).toMatchObject({ stepCount: 4 });
});

it.each(['light', 'dark'] as const)(
  'passes axe wcag22aa in the %s theme',
  async (theme) => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await render(
      <SubagentActivityGroup
        activities={[
          live(1, { title: 'Running comparison' }),
          canonical(2, { title: 'Completed comparison' }),
          canonical(3, {
            title: 'Partial comparison',
            status: 'incomplete',
            activity: 'Stopped at its limit',
          }),
          canonical(4, {
            title: 'Failed comparison',
            status: 'failed',
            activity: "Couldn't finish",
          }),
        ]}
      />,
    );
    await click(view.container.querySelectorAll('[data-subagent-row]')[1]!);
    const results = await axe.run(view.container, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    expect(results.violations).toEqual([]);
    await view.unmount();
    document.documentElement.classList.remove('dark');
  },
);
