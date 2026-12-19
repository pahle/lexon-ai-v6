import { afterEach, expect, test, vi } from 'vitest';
import { DownloadIcon } from 'lucide-react';
import {
  DataTabs,
  DataToolbar,
  FloatingActionBar,
  OnOffDot,
  OpenCell,
} from '../../src/components/data-views';
import { DocumentStatus } from '../../src/components/matters/documents/document-status';
import { render } from '../render';

afterEach(() => {
  document.body.innerHTML = '';
});

test('floating actions are built from the Button primitive and destructive actions use semantic destructive styling', async () => {
  const view = await render(
    <FloatingActionBar
      selectedIds={['one']}
      onClear={vi.fn()}
      actions={[
        { label: 'Download', icon: DownloadIcon, onSelect: vi.fn() },
        {
          label: 'Delete',
          icon: DownloadIcon,
          onSelect: vi.fn(),
          destructive: true,
        },
      ]}
    />,
  );
  const buttons = [...view.container.querySelectorAll('button')];
  expect(buttons.length).toBeGreaterThan(0);
  expect(buttons.every((button) => button.dataset.slot === 'button')).toBe(
    true,
  );
  const destructive = buttons.find((button) =>
    button.textContent?.includes('Delete'),
  )!;
  expect(destructive.className).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  expect(destructive.className).toContain('text-lexon-red-text');
  expect(view.container.firstElementChild?.className).toContain(
    'rounded-[12px]',
  );
  await view.unmount();
});

test('toggle and ready-status success colors use semantic tokens', async () => {
  const dot = await render(<OnOffDot on />);
  expect(dot.container.querySelector('span span')?.className).toContain(
    'bg-lexon-success',
  );
  const status = await render(
    <DocumentStatus status="ready" stage={null} reasonCode={null} />,
  );
  expect(status.container.firstElementChild?.className).toContain(
    'text-lexon-success',
  );
  expect(status.container.firstElementChild?.className).not.toContain(
    'text-green-',
  );
});

test('toolbar reset, tabs, open cells, and document-status retry use shared buttons', async () => {
  const toolbar = await render(
    <DataToolbar query="abc" onQuery={vi.fn()} onReset={vi.fn()} />,
  );
  const reset = [...toolbar.container.querySelectorAll('button')].find(
    (button) => button.textContent?.includes('Reset'),
  )!;
  expect(reset.dataset.slot).toBe('button');
  await toolbar.unmount();

  const tabs = await render(
    <DataTabs
      tabs={[{ value: 'one', label: 'One' }]}
      value="one"
      onChange={vi.fn()}
    />,
  );
  expect(
    tabs.container.querySelector('[role="tab"]')?.getAttribute('data-slot'),
  ).toBe('button');
  await tabs.unmount();

  const open = await render(<OpenCell label="Ayu" onOpen={vi.fn()} />);
  expect(open.container.querySelector('button')?.dataset.slot).toBe('button');
  await open.unmount();

  const retry = await render(
    <DocumentStatus
      status="failed"
      stage={null}
      reasonCode="invalid_pdf"
      onRetry={vi.fn()}
    />,
  );
  const retryButton = [...retry.container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Retry',
  )!;
  expect(retryButton.dataset.slot).toBe('button');
});
