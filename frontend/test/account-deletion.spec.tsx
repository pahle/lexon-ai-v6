import { act } from 'react';
import { expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, settle, settleUntil } from './render';
import { AccountSecurity } from '../src/components/auth/account-security';

vi.mock('../src/components/shell/workspace-provider', () => ({
  useWorkspace: () => ({
    identity: { user: { email: 'person@example.test' } },
    refreshIdentity: vi.fn(async () => {}),
  }),
}));
vi.mock('../src/lib/auth-client', () => ({
  authClient: { revokeOtherSessions: vi.fn(async () => ({ error: null })) },
}));

const securityBody = {
  version: 1,
  twoFactorEnabled: false,
  mfaVerified: false,
  reauthenticationExpiresAt: null,
  recoveryCodesRemaining: 0,
  passwordChangedAt: '2026-09-18T12:00:00.000Z',
};

test('account deletion requires typing DELETE and posts the irreversible confirmation', async () => {
  const calls: { path: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({
        path,
        method: init?.method ?? 'GET',
        body: String(init?.body ?? ''),
      });
      if (path === '/api/identity/security') return Response.json(securityBody);
      if (path === '/api/identity/sessions') return Response.json([]);
      if (path === '/api/identity/security/deletion' && init?.method === 'POST')
        return Response.json({
          id: '00000000-0000-4000-8000-000000000701',
          status: 'queued',
        });
      throw new Error(`Unexpected request ${path}`);
    },
  );
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountSecurity />
    </QueryClientProvider>,
  );
  await settleUntil(() =>
    Boolean(view.container.textContent?.includes('Delete account')),
  );
  const open = [...view.container.querySelectorAll('button')].find(
    (x) => x.textContent === 'Delete account',
  )!;
  await act(async () => open.click());
  await settle();
  const dialog = document.body.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain(
    'This is immediate and cannot be undone',
  );
  expect(dialog.textContent).toContain('Organization work stays');
  const confirm = dialog.querySelector(
    '[data-slot="alert-dialog-action"]',
  ) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  const input = dialog.querySelector('input[data-slot="input"]')!;
  expect(input.className).toContain('h-8');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'DELETE');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
  expect(confirm.disabled).toBe(false);
  await act(async () => confirm.click());
  await settle();
  expect(
    calls.some(
      (x) =>
        x.path === '/api/identity/security/deletion' &&
        x.method === 'POST' &&
        x.body?.includes('confirmIrreversible'),
    ),
  ).toBe(true);
  expect(dialog.textContent).toContain('Deletion started');
});
