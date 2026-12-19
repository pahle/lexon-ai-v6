import { expect, it, vi } from 'vitest';
import { act } from 'react';
import type { TabularApi } from '../src/lib/tabular-api';
import { TabularShareDialog } from '../src/components/tabular/tabular-share-dialog';
import { render, settleUntil } from './render';

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';

function shareClient(): TabularApi {
  return {
    listShares: vi.fn(async () => [
      {
        userId: '22222222-2222-4222-8222-222222222222',
        displayName: 'Rizky Pratama',
        email: 'rizky@kantorhukum.id',
        role: 'editor' as const,
        createdAt: '2026-12-16T09:00:00.000Z',
      },
    ]),
    grantShare: vi.fn(async () => ({
      userId: '33333333-3333-4333-8333-333333333333',
      displayName: 'Sari Wibowo',
      email: 'sari@kantorhukum.id',
      role: 'viewer' as const,
      createdAt: '2026-12-16T10:00:00.000Z',
    })),
    updateShare: vi.fn(async () => undefined),
    removeShare: vi.fn(async () => undefined),
  } as unknown as TabularApi;
}

it('lists current shares with roles inside the organization scope', async () => {
  const client = shareClient();
  const view = await render(
    <TabularShareDialog
      client={client}
      reviewId={REVIEW_ID}
      reviewName="Vendor agreement risk matrix"
      onClose={() => undefined}
    />,
  );
  await settleUntil(() =>
    (document.body.textContent ?? '').includes('Rizky Pratama'),
  );
  expect(document.body.textContent).toContain(
    'Share “Vendor agreement risk matrix”',
  );
  expect(document.body.textContent).toContain(
    'Sharing stays inside this organization',
  );
  expect(document.body.textContent).toContain('rizky@kantorhukum.id');
  expect(document.body.textContent).toContain('Editor');
  expect(
    document.body.querySelector('[data-slot="dialog-overlay"]'),
  ).toBeTruthy();
  await view.unmount();
});

it('adds a viewer share and removes an existing share', async () => {
  const client = shareClient();
  const view = await render(
    <TabularShareDialog
      client={client}
      reviewId={REVIEW_ID}
      reviewName="Vendor agreement risk matrix"
      onClose={() => undefined}
      members={[
        {
          userId: '33333333-3333-4333-8333-333333333333',
          displayName: 'Sari Wibowo',
          email: 'sari@kantorhukum.id',
        },
      ]}
    />,
  );
  await settleUntil(() =>
    (document.body.textContent ?? '').includes('Rizky Pratama'),
  );
  const emailInput = document.body.querySelector(
    'input[aria-label="Member email"]',
  ) as HTMLInputElement;
  expect(emailInput).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(emailInput, 'sari@kantorhukum.id');
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const shareButton = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Share',
  )!;
  await act(async () => shareButton.click());
  await settleUntil(
    () =>
      (client.grantShare as never as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.grantShare).toHaveBeenCalledWith(REVIEW_ID, {
    userId: '33333333-3333-4333-8333-333333333333',
    role: 'viewer',
  });
  const removeButtons = Array.from(
    document.body.querySelectorAll('button[aria-label^="Remove"]'),
  );
  expect(removeButtons.length).toBeGreaterThan(0);
  await act(async () => (removeButtons[0] as HTMLButtonElement).click());
  await settleUntil(
    () =>
      (client.removeShare as never as ReturnType<typeof vi.fn>).mock.calls
        .length > 0,
  );
  expect(client.removeShare).toHaveBeenCalledWith(
    REVIEW_ID,
    '22222222-2222-4222-8222-222222222222',
  );
  await view.unmount();
});

it('shows a retryable failure when the people list cannot load', async () => {
  let attempts = 0;
  const client = {
    ...shareClient(),
    listShares: vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('network down');
      return [];
    }),
  } as unknown as TabularApi;
  const view = await render(
    <TabularShareDialog
      client={client}
      reviewId={REVIEW_ID}
      reviewName="Vendor agreement risk matrix"
      onClose={() => undefined}
    />,
  );
  await settleUntil(() =>
    (document.body.textContent ?? '').includes('We could not load people'),
  );
  const retry = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent?.includes('Try again'),
  ) as HTMLButtonElement | undefined;
  expect(retry).toBeTruthy();
  await act(async () => retry!.click());
  await settleUntil(() => attempts === 2);
  await settleUntil(() =>
    (document.body.textContent ?? '').includes(
      'Only you can access this review',
    ),
  );
  await view.unmount();
});
