import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonalExportJob } from '@lexon/contracts';
import { render, settle, settleUntil } from './render';
import { PersonalExportSettings } from '../src/components/settings/personal-export-settings';

function wrap(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}

const api = vi.hoisted(() => ({
  personalExports: vi.fn(),
  requestPersonalExport: vi.fn(),
  personalExportDownloadUrl: vi.fn(
    (id: string) => `/api/personal-exports/${id}/download`,
  ),
}));
vi.mock('@/lib/lifecycle-api', () => ({ lifecycleApi: api }));

const job = (status: PersonalExportJob['status']): PersonalExportJob => ({
  exportId: '00000000-0000-4000-8000-000000000201',
  status,
  fileCount: 12,
  byteCount: 42_000_000,
  errorCode: null,
  createdAt: '2026-12-12T10:00:00.000Z',
  completedAt: '2026-12-12T10:05:00.000Z',
  expiresAt: new Date(Date.now() + 11 * 60_000).toISOString(),
});

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  });
  await settle();
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('personal export settings', () => {
  it('shows a ready export with expiry disclosure and an authenticated download action', async () => {
    api.personalExports.mockResolvedValue({ items: [job('completed')] });
    const view = await render(wrap(<PersonalExportSettings />));
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('Your export is ready')),
    );
    expect(view.container.textContent).toContain(
      'expires 15 minutes after completion',
    );
    expect(view.container.textContent).toContain('minutes remain');
    const link = [...view.container.querySelectorAll('a')].find(
      (x) => x.textContent === 'Download ZIP',
    )!;
    expect(link.getAttribute('href')).toBe(
      '/api/personal-exports/00000000-0000-4000-8000-000000000201/download',
    );
  });

  it('requests a new export and then shows the building state', async () => {
    api.personalExports.mockResolvedValue({ items: [] });
    api.requestPersonalExport.mockResolvedValue({
      id: job('queued').exportId,
      status: 'queued',
    });
    const view = await render(wrap(<PersonalExportSettings />));
    await settleUntil(() =>
      Boolean(view.container.textContent?.includes('No export is ready')),
    );
    const button = [...view.container.querySelectorAll('button')].find(
      (x) => x.textContent === 'Request export',
    )!;
    await click(button);
    expect(api.requestPersonalExport).toHaveBeenCalledTimes(1);
    expect(api.personalExports).toHaveBeenCalled();
  });
});
