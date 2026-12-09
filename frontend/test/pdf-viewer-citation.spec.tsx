import { expect, it, vi } from 'vitest';
import {
  PdfViewer,
  type PdfDocumentHandle,
} from '../src/components/matters/documents/pdf-viewer';
import { render, settleUntil } from './render';

function fakeDocument(): PdfDocumentHandle {
  return {
    pageCount: 4,
    renderPage: vi.fn(async (_page, canvas) => {
      canvas.style.width = '600px';
      canvas.style.height = '800px';
    }),
    pageSize: vi.fn(async () => ({ width: 600, height: 800 })),
    destroy: vi.fn(async () => undefined),
  };
}

it('opens the citation page and paints the r22 flash highlight from the anchor bbox', async () => {
  const view = await render(
    <PdfViewer
      document={fakeDocument()}
      initialPage={2}
      initialZoom={100}
      citationAnchor={{
        page: 2,
        bbox: { x: 100, y: 500, width: 220, height: 24 },
      }}
    />,
  );
  await settleUntil(
    () => view.container.querySelector('[data-citation-highlight]') !== null,
  );
  const highlight = view.container.querySelector(
    '[data-citation-highlight]',
  ) as HTMLElement;
  expect(highlight).toBeTruthy();
  expect(highlight.style.left).toBe('100px');
  expect(highlight.style.width).toBe('220px');
  expect(highlight.style.height).toBe('24px');
  expect(highlight.className).toContain('animate-');
  expect(highlight.className).toContain('shadow');
  await view.unmount();
});

it('suppresses the flash animation under reduced motion', async () => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  })) as typeof window.matchMedia;
  const view = await render(
    <PdfViewer
      document={fakeDocument()}
      initialZoom={100}
      citationAnchor={{ page: 1, bbox: { x: 1, y: 2, width: 3, height: 4 } }}
    />,
  );
  await settleUntil(
    () => view.container.querySelector('[data-citation-highlight]') !== null,
  );
  const highlight = view.container.querySelector(
    '[data-citation-highlight]',
  ) as HTMLElement;
  expect(highlight.className).toContain('motion-reduce:animate-none');
  await view.unmount();
  window.matchMedia = original;
});
