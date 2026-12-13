import { act } from 'react';
import { expect, it } from 'vitest';
import type { WebReadActivityData } from '@lexon/contracts';
import { WebReadActivityRow } from '../src/components/chat/web-read-activity';
import { render, settle } from './render';

// F11 read-pill title fidelity (owner-ruled wire extension): the done pill
// names host and page title exactly as the approved r25 prototype — host in
// plain weight, em-dash separator, the title carrying the foreground emphasis;
// the detail panel opens with the full Title row. Pages without a title fall
// back to the host-only rendering.

function readData(
  overrides: Partial<WebReadActivityData> = {},
): WebReadActivityData {
  return {
    operationId: '66666666-6666-4666-8666-666666666666',
    v: 1,
    url: 'https://peraturan.bpk.go.id/pp-71-2019',
    finalUrl: 'https://peraturan.bpk.go.id/pp-71-2019/full',
    title: null,
    state: 'done',
    errorKind: null,
    ...overrides,
  };
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

it('renders the done pill as Read host — title with the title in foreground weight', async () => {
  const view = await render(
    <WebReadActivityRow
      activity={readData({ title: 'PP 71/2019 — text as promulgated' })}
    />,
  );
  const row = view.container.querySelector('[data-web-read-activity]');
  expect(row).toBeTruthy();
  expect(row?.textContent).toContain('Read');
  expect(row?.textContent).toContain('peraturan.bpk.go.id');
  expect(row?.textContent).toContain('—');
  expect(row?.textContent).toContain('PP 71/2019 — text as promulgated');
  const strong = row?.querySelector('strong');
  expect(strong?.textContent).toBe('PP 71/2019 — text as promulgated');
  await view.unmount();
});

it('keeps the host-only fallback with foreground host when the page has no title', async () => {
  const view = await render(<WebReadActivityRow activity={readData()} />);
  const row = view.container.querySelector('[data-web-read-activity]');
  expect(row?.textContent).toContain('Read');
  expect(row?.textContent).toContain('peraturan.bpk.go.id');
  expect(row?.textContent).not.toContain('—');
  const strong = row?.querySelector('strong');
  expect(strong?.textContent).toBe('peraturan.bpk.go.id');
  await view.unmount();
});

it('opens the detail panel with the full Title row first when present', async () => {
  const view = await render(
    <WebReadActivityRow
      activity={readData({
        title:
          'Peraturan Pemerintah No. 71 Tahun 2019 tentang Penyelenggaraan Sistem dan Transaksi Elektronik',
      })}
    />,
  );
  await click(view.container.querySelector('[data-web-read-activity]')!);
  const detail = view.container.querySelector('[data-web-read-detail]');
  expect(detail).toBeTruthy();
  expect(detail?.textContent).toContain('Title');
  expect(detail?.textContent).toContain(
    'Peraturan Pemerintah No. 71 Tahun 2019 tentang Penyelenggaraan Sistem dan Transaksi Elektronik',
  );
  // prototype row order: Title before Host
  const text = detail?.textContent ?? '';
  expect(text.indexOf('Title')).toBeLessThan(text.indexOf('Host'));
  await view.unmount();
});

it('omits the Title row in the detail when the page has none', async () => {
  const view = await render(<WebReadActivityRow activity={readData()} />);
  await click(view.container.querySelector('[data-web-read-activity]')!);
  const detail = view.container.querySelector('[data-web-read-detail]');
  expect(detail?.textContent).not.toContain('Title');
  await view.unmount();
});

it('never renders the title in the running or error states', async () => {
  const running = await render(
    <WebReadActivityRow
      activity={readData({
        state: 'started',
        finalUrl: null,
        title: 'PP 71/2019 — text as promulgated',
      })}
    />,
  );
  const runningRow = running.container.querySelector('[data-web-read-running]');
  expect(runningRow?.textContent).toContain('Reading');
  expect(runningRow?.textContent).not.toContain('PP 71/2019');
  await running.unmount();
  const failed = await render(
    <WebReadActivityRow
      activity={readData({ state: 'error', errorKind: 'upstream' })}
    />,
  );
  expect(failed.container.textContent).toContain('Couldn’t read');
  await failed.unmount();
});
