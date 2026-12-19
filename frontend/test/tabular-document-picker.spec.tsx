import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { TabularDocumentPicker } from '../src/components/tabular/tabular-document-picker';
import { render, settleUntil } from './render';

it('uses the shared dialog overlay', async () => {
  const view = await render(
    <TabularDocumentPicker
      loadOptions={vi.fn(async () => [])}
      onAdd={vi.fn(async () => undefined)}
      onClose={() => undefined}
    />,
  );
  await settleUntil(
    () => document.body.querySelector('[role="dialog"]') !== null,
  );
  expect(
    document.body.querySelector('[data-slot="dialog-overlay"]'),
  ).toBeTruthy();
  await view.unmount();
});

it('offers retry when indexed documents cannot load', async () => {
  let attempts = 0;
  const loadOptions = vi.fn(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('offline');
    return [];
  });
  const view = await render(
    <TabularDocumentPicker
      loadOptions={loadOptions}
      onAdd={vi.fn(async () => undefined)}
      onClose={() => undefined}
    />,
  );
  await settleUntil(() =>
    (document.body.textContent ?? '').includes(
      'We could not load indexed documents',
    ),
  );
  const retry = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Try again'),
  ) as HTMLButtonElement | undefined;
  expect(retry).toBeTruthy();
  await act(async () => retry!.click());
  await settleUntil(() => attempts === 2);
  await view.unmount();
});
