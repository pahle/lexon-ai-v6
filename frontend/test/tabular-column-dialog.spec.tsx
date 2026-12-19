import { expect, it, vi } from 'vitest';
import { act } from 'react';
import type { TabularColumn } from '@lexon/contracts';
import { TabularColumnDialog } from '../src/components/tabular/tabular-column-dialog';
import { render, settleUntil } from './render';

const COLUMN: TabularColumn = {
  id: '33333333-3333-4333-8333-333333333333',
  reviewId: '11111111-1111-4111-8111-111111111111',
  position: 0,
  label: 'Notice period',
  question: 'What notice period applies?',
  outputType: 'text',
  options: null,
  modelOverride: null,
  version: 1,
};

it('uses the shared dialog overlay and form controls', async () => {
  const view = await render(
    <TabularColumnDialog
      column={COLUMN}
      staleCount={0}
      mode="add"
      onClose={() => undefined}
      onSave={vi.fn(async () => undefined)}
    />,
  );
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(
    document.body.querySelector('[data-slot="dialog-overlay"]'),
  ).toBeTruthy();
  expect(document.body.querySelector('input#column-edit-label')).toBeTruthy();
  expect(
    document.body.querySelector('textarea#column-edit-question'),
  ).toBeTruthy();
  expect(document.body.querySelector('select')).toBeNull();
  expect(
    document.body.querySelector('[data-slot="select-trigger"]'),
  ).toBeTruthy();
  await view.unmount();
});

it('validates the extraction question before saving', async () => {
  const onSave = vi.fn(async () => undefined);
  const view = await render(
    <TabularColumnDialog
      column={COLUMN}
      staleCount={0}
      mode="add"
      onClose={() => undefined}
      onSave={onSave}
    />,
  );
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  const label =
    document.body.querySelector<HTMLInputElement>('#column-edit-label')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(label, 'Liability cap');
    label.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const dialog = document.body.querySelector('[role="dialog"]')!;
  const save = Array.from(dialog.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Add column',
  ) as HTMLButtonElement;
  await act(async () => save.click());
  expect(onSave).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Enter the extraction question');
  await view.unmount();
});
