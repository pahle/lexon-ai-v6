import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoAccessState,
  NoResultsState,
} from '../../src/components/states';
import { render } from '../render';

const presentErrorMock = vi.hoisted(() =>
  vi.fn((input: { subject?: string; context: string }) => ({
    category: 'offline' as const,
    code: 'NETWORK_OFFLINE',
    title: 'Connection interrupted',
    body: `We could not load ${input.subject ?? 'the list'}. Check your connection, then try again.`,
    action: { kind: 'reconnect' as const, label: 'Try again' },
    surface:
      input.context === 'inline' ? ('inline' as const) : ('state' as const),
  })),
);
vi.mock('@/lib/errors/present-error', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../src/lib/errors/present-error')>();
  return { ...original, presentError: presentErrorMock };
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
  document.body.innerHTML = '';
  presentErrorMock.mockClear();
});

function visibleText(root: HTMLElement) {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node instanceof HTMLElement) {
      if (
        node.classList.contains('sr-only') ||
        node.getAttribute('aria-hidden') === 'true'
      )
        return;
      if (node instanceof SVGElement) return;
    }
    if (node.nodeType === Node.TEXT_NODE) parts.push(node.textContent ?? '');
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  walk(root);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

async function scan(node: HTMLElement, context: string) {
  const results = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false } },
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
  });
  expect(
    results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((target) => target.target.join(' ')).join(', ')}`,
    ),
    context,
  ).toEqual([]);
}

describe('LoadingState', () => {
  it('page layout exposes only assistive copy and renders title plus the requested label/control rows', async () => {
    const view = await render(
      <LoadingState label="Loading matter settings" layout="page" rows={4} />,
    );
    const state = view.container.querySelector(
      '[data-slot="loading-state"]',
    ) as HTMLElement;
    expect(state).not.toBeNull();
    expect(state.dataset.layout).toBe('page');
    expect(state.getAttribute('role')).toBe('status');
    expect(state.querySelector('.sr-only')?.textContent).toBe(
      'Loading matter settings',
    );
    expect(visibleText(state)).toBe('');
    expect(
      state.querySelectorAll('[data-slot="loading-state-row"]'),
    ).toHaveLength(4);
    expect(
      state.querySelector('[data-slot="loading-state-title"]'),
    ).not.toBeNull();
    await view.unmount();
  });

  it('list layout renders exactly rows skeleton rows shaped like data rows', async () => {
    const view = await render(
      <LoadingState label="Loading documents" layout="list" rows={5} />,
    );
    const state = view.container.querySelector(
      '[data-slot="loading-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('list');
    expect(state.getAttribute('role')).toBe('status');
    expect(state.getAttribute('aria-busy')).toBe('true');
    expect(
      state.querySelectorAll('[data-slot="loading-state-row"]'),
    ).toHaveLength(5);
    expect(
      state.querySelectorAll(
        '[data-slot="loading-state-row"] [data-slot="skeleton"]',
      ).length,
    ).toBeGreaterThan(5);
    expect(visibleText(state)).toBe('');
    await view.unmount();
  });

  it('inline layout is one 12px skeleton line without visible copy', async () => {
    const view = await render(
      <LoadingState label="Loading sharing settings" layout="inline" />,
    );
    const state = view.container.querySelector(
      '[data-slot="loading-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('inline');
    expect(state.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(1);
    const skeleton = state.querySelector(
      '[data-slot="skeleton"]',
    ) as HTMLElement;
    expect(skeleton.className).toContain('h-3');
    expect(visibleText(state)).toBe('');
    await view.unmount();
  });
});

describe('EmptyState', () => {
  const longTitle =
    'Perjanjian Kerja Sama Operasi Pembangunan dan Pengelolaan Kawasan Industri Terpadu';

  for (const layout of ['page', 'list'] as const) {
    it(`${layout} layout renders the canonical tile, title, one sentence, and wrapping long Indonesian titles`, async () => {
      const view = await render(
        <EmptyState
          layout={layout}
          title={longTitle}
          description="Upload a document to begin."
          action={<button type="button">Upload document</button>}
        />,
      );
      const state = view.container.querySelector(
        '[data-slot="empty-state"]',
      ) as HTMLElement;
      expect(state.dataset.layout).toBe(layout);
      const icon = state.querySelector(
        '[data-slot="empty-icon"]',
      ) as HTMLElement;
      expect(icon.className).toContain('size-10');
      expect(icon.className).toContain('rounded-[10px]');
      const title = state.querySelector(
        '[data-slot="empty-title"]',
      ) as HTMLElement;
      expect(title.className).toContain(
        layout === 'page' ? 'text-base' : 'text-[15px]',
      );
      expect(title.className).toContain('font-semibold');
      expect(title.className).toMatch(/text-wrap|wrap-anywhere|break-words/);
      expect(title.className).not.toContain('truncate');
      const description = state.querySelector(
        '[data-slot="empty-description"]',
      ) as HTMLElement;
      expect(description.className).toContain('text-[13px]');
      expect(state.textContent).toContain(longTitle);
      expect(state.textContent).toContain('Upload a document to begin.');
      expect(state.textContent).toContain('Upload document');
      await view.unmount();
    });
  }

  it('inline layout is one compact muted line, not the tile pattern', async () => {
    const view = await render(
      <EmptyState
        layout="inline"
        title="No documents"
        description="Upload a document to begin."
      />,
    );
    const state = view.container.querySelector(
      '[data-slot="empty-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('inline');
    expect(state.tagName).toBe('P');
    expect(state.className).toContain('text-[13px]');
    expect(state.className).toContain('text-muted-foreground');
    expect(state.querySelector('[data-slot="empty-icon"]')).toBeNull();
    expect(state.textContent).toContain('No documents');
    expect(state.textContent).toContain('Upload a document to begin.');
    await view.unmount();
  });
});

describe('NoResultsState', () => {
  it('page/list layouts name the query, explain recovery, and reset filters', async () => {
    const onReset = vi.fn();
    const view = await render(
      <NoResultsState
        layout="list"
        thing="documents"
        query="akta pendirian yang tidak ada"
        onReset={onReset}
      />,
    );
    const state = view.container.querySelector(
      '[data-slot="no-results-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('list');
    expect(state.textContent).toContain(
      'No documents match “akta pendirian yang tidak ada”',
    );
    expect(state.textContent).toContain(
      'Try other words or reset the filters.',
    );
    const reset = Array.from(state.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Reset filters'),
    ) as HTMLButtonElement;
    expect(reset).toBeDefined();
    expect(reset.querySelector('svg')).not.toBeNull();
    reset.click();
    expect(onReset).toHaveBeenCalledOnce();
    await view.unmount();
  });

  it('page/list layouts use the filter copy when no query remains and inline is one compact line with reset', async () => {
    const filtered = await render(
      <NoResultsState layout="page" thing="matters" onReset={vi.fn()} />,
    );
    expect(filtered.container.textContent).toContain(
      'No matters match these filters',
    );
    await filtered.unmount();

    const onReset = vi.fn();
    const inline = await render(
      <NoResultsState
        layout="inline"
        thing="documents"
        query="akta"
        onReset={onReset}
      />,
    );
    const state = inline.container.querySelector(
      '[data-slot="no-results-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('inline');
    expect(state.tagName).toBe('P');
    expect(state.className).toContain('text-[13px]');
    expect(state.querySelector('[data-slot="empty-icon"]')).toBeNull();
    expect(state.textContent).toBe(
      'No documents match “akta”. Try other words or Reset filters.',
    );
    const reset = Array.from(state.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Reset'),
    ) as HTMLButtonElement;
    expect(reset.className).toContain('underline');
    reset.click();
    expect(onReset).toHaveBeenCalledOnce();
    await inline.unmount();
  });
});

describe('ErrorState', () => {
  for (const layout of ['page', 'list'] as const) {
    it(`${layout} layout uses the presenter copy in the canonical 12px error row`, async () => {
      const onRetry = vi.fn();
      const view = await render(
        <ErrorState
          layout={layout}
          thing="documents"
          error={{ code: 'NETWORK_OFFLINE' }}
          onRetry={onRetry}
        />,
      );
      expect(presentErrorMock).toHaveBeenCalledWith(
        expect.objectContaining({
          context: layout,
          subject: 'documents',
          error: { code: 'NETWORK_OFFLINE' },
        }),
      );
      const state = view.container.querySelector(
        '[data-slot="error-state"]',
      ) as HTMLElement;
      expect(state.dataset.layout).toBe(layout);
      expect(state.getAttribute('role')).toBe('alert');
      expect(state.className).toContain('bg-muted');
      expect(state.className).toContain('border');
      expect(state.className).toContain('rounded-[12px]');
      expect(state.className).not.toContain('rounded-xl');
      expect(state.className).toContain('py-2.5');
      expect(state.className).toContain('pr-2.5');
      expect(state.className).toContain('pl-3.5');
      expect(state.className).toContain('text-[15px]');
      expect(state.textContent).toContain('We could not load documents.');
      expect(state.textContent).toContain(
        'Check your connection, then try again.',
      );
      const retry = Array.from(state.querySelectorAll('button')).find(
        (button) => button.textContent?.includes('Try again'),
      ) as HTMLButtonElement;
      expect(retry).toBeDefined();
      expect(retry.querySelector('svg')).not.toBeNull();
      retry.click();
      expect(onRetry).toHaveBeenCalledOnce();
      await view.unmount();
    });
  }

  it('keeps the error row visible with a busy Try again while retrying', async () => {
    const view = await render(
      <ErrorState layout="list" thing="documents" onRetry={vi.fn()} retrying />,
    );
    const state = view.container.querySelector(
      '[data-slot="error-state"]',
    ) as HTMLElement;
    expect(state).not.toBeNull();
    const retry = Array.from(state.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Try again'),
    ) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.querySelector('svg')?.classList.contains('animate-spin')).toBe(
      true,
    );
    expect(
      view.container.querySelector('[data-slot="empty-state"]'),
    ).toBeNull();
    await view.unmount();
  });

  it('inline layout is one compact muted line with an underlined retry', async () => {
    const onRetry = vi.fn();
    const view = await render(
      <ErrorState layout="inline" thing="recent chats" onRetry={onRetry} />,
    );
    expect(presentErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({ context: 'inline', subject: 'recent chats' }),
    );
    const state = view.container.querySelector(
      '[data-slot="error-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('inline');
    expect(state.tagName).toBe('P');
    expect(state.className).toContain('text-[13px]');
    expect(state.className).toContain('text-muted-foreground');
    expect(state.getAttribute('role')).toBe('alert');
    const retry = Array.from(state.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Try again'),
    ) as HTMLButtonElement;
    expect(retry.className).toContain('underline');
    retry.click();
    expect(onRetry).toHaveBeenCalledOnce();
    await view.unmount();
  });
});

describe('NoAccessState', () => {
  it('linked route actions use link semantics without a native-button warning', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const view = await render(
        <NoAccessState
          layout="route"
          action={{ label: 'Go to workspace', href: '/workspace' }}
        />,
      );
      const action = view.container.querySelector('a[href="/workspace"]');
      expect(action).not.toBeNull();
      expect(action?.getAttribute('role')).toBeNull();
      expect(
        [...errorSpy.mock.calls, ...warnSpy.mock.calls].some((call) =>
          call.some(
            (part) =>
              typeof part === 'string' && part.includes('native <button>'),
          ),
        ),
      ).toBe(false);
      await view.unmount();
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('route layout is the shared StatusPage with a lock icon, one title, one sentence, and a safe action', async () => {
    const view = await render(
      <NoAccessState
        layout="route"
        title="You do not have access"
        text="Ask the owner for access, or return to your workspace."
        action={{ label: 'Go to workspace', href: '/workspace' }}
      />,
    );
    const page = view.container.querySelector(
      '[data-slot="status-page"]',
    ) as HTMLElement;
    expect(page).not.toBeNull();
    expect(page.querySelectorAll('h1')).toHaveLength(1);
    expect(page.querySelector('h1')?.textContent).toBe(
      'You do not have access',
    );
    expect(
      page.querySelectorAll('[data-slot="status-page-icon"] svg'),
    ).toHaveLength(1);
    expect(page.textContent).toContain(
      'Ask the owner for access, or return to your workspace.',
    );
    expect(page.textContent).not.toContain('Sengketa Sewa Ruko');
    const action = page.querySelector('a[href="/workspace"]');
    expect(action?.textContent).toBe('Go to workspace');
    await view.unmount();
  });

  it('inline layout is one compact muted line with a lock icon', async () => {
    const view = await render(
      <NoAccessState
        layout="inline"
        text="You do not have access to these sharing settings."
      />,
    );
    const state = view.container.querySelector(
      '[data-slot="no-access-state"]',
    ) as HTMLElement;
    expect(state.dataset.layout).toBe('inline');
    expect(state.tagName).toBe('P');
    expect(state.className).toContain('text-[13px]');
    expect(state.className).toContain('text-muted-foreground');
    expect(state.querySelector('svg')).not.toBeNull();
    expect(state.textContent).toContain(
      'You do not have access to these sharing settings.',
    );
    await view.unmount();
  });
});

describe('states kit accessibility', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`passes axe in ${theme} theme`, async () => {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      const view = await render(
        <main>
          <LoadingState label="Loading documents" layout="list" rows={2} />
          <EmptyState
            layout="list"
            title="No documents"
            description="Upload a document to begin."
          />
          <NoResultsState
            layout="list"
            thing="documents"
            query="akta"
            onReset={vi.fn()}
          />
          <ErrorState layout="list" thing="documents" onRetry={vi.fn()} />
          <NoAccessState
            layout="inline"
            text="You do not have access to these settings."
          />
        </main>,
      );
      await scan(view.container, `${theme} states kit`);
      await view.unmount();
    });
  }
});
