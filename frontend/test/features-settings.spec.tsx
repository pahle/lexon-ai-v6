import { expect, it, vi } from 'vitest';
import { FeaturesSettings } from '../src/components/settings/features-settings';
import type { FeaturesApi } from '../src/lib/features-api';
import { render, settle } from './render';

const client = (over: Partial<FeaturesApi> = {}): FeaturesApi => ({
  webResearch: vi.fn(async () => ({ enabled: false, available: true })),
  setWebResearch: vi.fn(async () => ({ enabled: true, available: true })),
  ...over,
});

it('renders the web research control when the feature is available', async () => {
  const view = await render(<FeaturesSettings client={client()} />);
  try {
    await settle();
    expect(view.container.querySelector('h2')?.textContent).toBe('Features');
    expect(view.container.textContent).toContain('Web research');
    expect(view.container.textContent).toContain(
      'Your documents are never sent.',
    );
    expect(
      view.container
        .querySelector('[role="switch"]')
        ?.getAttribute('aria-label'),
    ).toBe('Web research');
  } finally {
    await view.unmount();
  }
});

it('explains web research when the deployment has no search provider instead of leaving the panel blank', async () => {
  const view = await render(
    <FeaturesSettings
      client={client({
        webResearch: vi.fn(async () => ({ enabled: false, available: false })),
      })}
    />,
  );
  try {
    await settle();
    expect(view.container.querySelector('h2')?.textContent).toBe('Features');
    expect(view.container.textContent).toContain('Web research');
    expect(view.container.textContent).toContain('Unavailable');
    expect(view.container.textContent).toContain(
      'not configured on this Lexon deployment',
    );
    expect(view.container.querySelector('[role="switch"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it('uses skeleton and error states for loading and load failure', async () => {
  let resolveLoad: ((state: { enabled: boolean; available: boolean }) => void) | undefined;
  const pending = new Promise<{ enabled: boolean; available: boolean }>(
    (resolve) => {
      resolveLoad = resolve;
    },
  );
  const loadingView = await render(
    <FeaturesSettings client={client({ webResearch: vi.fn(() => pending) })} />,
  );
  try {
    expect(loadingView.container.querySelector('.animate-pulse')).not.toBeNull();
    expect(loadingView.container.textContent).not.toContain('Loading');
    resolveLoad!({ enabled: false, available: true });
  } finally {
    await loadingView.unmount();
  }

  const failedView = await render(
    <FeaturesSettings
      client={client({
        webResearch: vi.fn(async () => {
          throw new Error('offline');
        }),
      })}
    />,
  );
  try {
    await settle();
    expect(failedView.container.querySelector('[role="alert"]')?.textContent).toBe(
      'We could not load feature settings. Try again in a moment.',
    );
  } finally {
    await failedView.unmount();
  }
});
