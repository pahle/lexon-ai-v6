import { expect, it, vi } from 'vitest';
import type { TabularRunEstimate } from '@lexon/contracts';
import { TabularCostDialog } from '../src/components/tabular/tabular-cost-dialog';
import { TabularRerunDialog } from '../src/components/tabular/tabular-rerun-dialog';
import { act } from 'react';
import { render, settle } from './render';

function estimate(
  overrides: Partial<TabularRunEstimate> = {},
): TabularRunEstimate {
  return {
    version: 2,
    rowCount: 50,
    columnCount: 20,
    targetCellCount: 1000,
    estimatedModelCalls: 50,
    estimatedInputTokensMin: 500_000,
    estimatedInputTokensMax: 800_000,
    estimatedOutputTokens: 160_000,
    estimatedCostUsdMin: 0.62,
    estimatedCostUsdMax: 0.94,
    ...overrides,
  };
}

it('cost dialog shows dimensions, calls, cost, and the manual-edit guarantee', async () => {
  const view = await render(
    <TabularCostDialog
      estimate={estimate()}
      state="ready"
      onCancel={() => undefined}
      onRun={() => undefined}
    />,
  );
  await settle();
  const text = document.body.textContent ?? '';
  expect(text).toContain('Run tabular review?');
  expect(text).toContain('50 × 20');
  expect(text).toContain('50');
  expect(text).toContain('$0.62');
  expect(text).toContain('$0.94');
  expect(text).toContain('Manual edits are never overwritten');
  expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
  await view.unmount();
});

it('cost dialog run action carries the estimate version', async () => {
  const onRun = vi.fn();
  const view = await render(
    <TabularCostDialog
      estimate={estimate()}
      state="ready"
      onCancel={() => undefined}
      onRun={onRun}
    />,
  );
  await settle();
  const run = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Run review'),
  );
  await act(async () => run?.click());
  await settle();
  expect(onRun).toHaveBeenCalledWith(2);
  await view.unmount();
});

it('cost dialog disables the run action while starting', async () => {
  const view = await render(
    <TabularCostDialog
      estimate={estimate()}
      state="starting"
      onCancel={() => undefined}
      onRun={() => undefined}
    />,
  );
  await settle();
  const run = Array.from(
    document.body.querySelectorAll<HTMLButtonElement>('button'),
  ).find((button) => button.textContent?.includes('Run review'));
  expect(run?.disabled).toBe(true);
  await view.unmount();
});

it('rerun dialog counts stale and failed cells and defaults to keeping manual edits', async () => {
  const view = await render(
    <TabularRerunDialog
      staleCount={160}
      errorCount={4}
      manualCount={2}
      state="ready"
      onCancel={() => undefined}
      onRerun={() => undefined}
    />,
  );
  await settle();
  const text = document.body.textContent ?? '';
  expect(text).toContain('Re-run stale and failed cells?');
  expect(text).toContain('164 cells are stale or failed');
  expect(text).toContain('Done cells are not repeated');
  expect(text).toContain('Keep 2 manual edits');
  const checkbox = document.body.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  );
  expect(checkbox?.checked).toBe(true);
  expect(document.body.querySelector('[role="alertdialog"]')).toBeTruthy();
  await view.unmount();
});

it('rerun confirmation carries the overwrite choice', async () => {
  const onRerun = vi.fn();
  const view = await render(
    <TabularRerunDialog
      staleCount={160}
      errorCount={4}
      manualCount={2}
      state="ready"
      onCancel={() => undefined}
      onRerun={onRerun}
    />,
  );
  await settle();
  const checkbox = document.body.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  )!;
  await act(async () => checkbox.click());
  await settle();
  const run = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Re-run 164 cells'),
  );
  await act(async () => run?.click());
  await settle();
  // Unchecked "keep manual edits" means overwriteManualEdits: true.
  expect(onRerun).toHaveBeenCalledWith({ overwriteManualEdits: true });
  await view.unmount();
});
