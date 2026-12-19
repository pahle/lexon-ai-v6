import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import type { TabularApi } from '../src/lib/tabular-api';
import { TabularNewReviewPage } from '../src/components/tabular/tabular-new-review-page';
import { render, settle, settleUntil } from './render';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/reviews/new',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  pushMock.mockClear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

it('creates a standalone review and routes to its grid screen', async () => {
  const client = {
    create: vi.fn(async () => ({
      id: '99999999-9999-4999-8999-999999999999',
      matterId: null,
      scope: 'standalone' as const,
      name: 'Vendor comparison',
      version: 1,
      status: 'draft' as const,
      rowCount: 0,
      columnCount: 0,
      role: 'owner' as const,
      canEdit: true,
      canRun: true,
      canManageShares: true,
      updatedAt: '2026-12-16T10:00:00.000Z',
      createdAt: '2026-12-16T10:00:00.000Z',
      columns: [],
      rows: [],
      cells: [],
    })),
  } as unknown as TabularApi;
  const view = await render(<TabularNewReviewPage client={client} />);
  const container = view.container;
  await settleUntil(() => container.querySelector('input') !== null);
  const nameField = container.querySelector(
    'input[aria-label="Review name"]',
  ) as HTMLInputElement;
  expect(nameField).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(nameField, 'Vendor comparison');
    nameField.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const createButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Create review',
  )!;
  expect(createButton).toBeTruthy();
  await act(async () => createButton.click());
  let ticks = 0;
  while (
    (client.create as never as ReturnType<typeof vi.fn>).mock.calls.length ===
      0 &&
    ticks < 15
  ) {
    await settle();
    ticks += 1;
  }
  expect(client.create).toHaveBeenCalledWith({
    name: 'Vendor comparison',
    matterId: null,
  });
  ticks = 0;
  while (pushMock.mock.calls.length === 0 && ticks < 15) {
    await settle();
    ticks += 1;
  }
  expect(pushMock).toHaveBeenCalledWith(
    '/reviews/99999999-9999-4999-8999-999999999999',
  );
  await view.unmount();
});

function createClient(result: Promise<unknown>): TabularApi {
  return {
    create: vi.fn(async () => result),
  } as unknown as TabularApi;
}

async function fillName(container: HTMLElement, value: string) {
  const field = container.querySelector(
    'input[aria-label="Review name"]',
  ) as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('uses the serif page title and confirms the standalone destination', async () => {
  const view = await render(
    <TabularNewReviewPage client={createClient(Promise.resolve({}))} />,
  );
  const title = view.container.querySelector('h1');
  expect(title?.className).toContain('font-serif');
  expect(view.container.textContent).toContain(
    'The review is saved as a standalone review in this workspace.',
  );
  await view.unmount();
});

it('explains empty-name validation instead of silently ignoring submit', async () => {
  const client = createClient(Promise.resolve({}));
  const view = await render(<TabularNewReviewPage client={client} />);
  const createButton = Array.from(
    view.container.querySelectorAll('button'),
  ).find(
    (button) => button.textContent?.trim() === 'Create review',
  ) as HTMLButtonElement;
  expect(createButton.disabled).toBe(false);
  await act(async () => createButton.click());
  expect(client.create).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain('Enter a review name');
  await view.unmount();
});

it('maps create failures to stable user-facing copy', async () => {
  const client = {
    create: vi.fn(async () => {
      throw new Error('POST /api/tabular-reviews failed with 500');
    }),
  } as unknown as TabularApi;
  const view = await render(<TabularNewReviewPage client={client} />);
  await fillName(view.container, 'Vendor comparison');
  const createButton = Array.from(
    view.container.querySelectorAll('button'),
  ).find(
    (button) => button.textContent?.trim() === 'Create review',
  ) as HTMLButtonElement;
  await act(async () => createButton.click());
  await settleUntil(() =>
    (view.container.textContent ?? '').includes(
      'We could not create the review. Try again.',
    ),
  );
  expect(view.container.textContent).not.toContain(
    'POST /api/tabular-reviews failed with 500',
  );
  await view.unmount();
});
