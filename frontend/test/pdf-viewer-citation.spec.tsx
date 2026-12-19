import { expect, it, vi } from 'vitest';
import {
  PdfViewer,
  type PdfDocumentHandle,
} from '../src/components/matters/documents/pdf-viewer';
import globalsCss from '../src/app/globals.css?raw';
import { render, settleUntil } from './render';

function bracedBlock(source: string, opening: RegExp) {
  const match = opening.exec(source);
  if (!match) throw new Error(`missing CSS block: ${opening}`);
  const bodyStart = match.index + match[0].length;
  let depth = 1;
  let cursor = bodyStart;
  while (cursor < source.length && depth > 0) {
    if (source[cursor] === '{') depth += 1;
    if (source[cursor] === '}') depth -= 1;
    cursor += 1;
  }
  if (depth !== 0) throw new Error(`unterminated CSS block: ${opening}`);
  return source.slice(bodyStart, cursor - 1);
}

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
  expect(highlight.className).toContain('lexon-citeflash');
  expect(highlight.className).toContain('motion-reduce:animate-none');
  await view.unmount();
});

it('keeps the cited passage legible while flashing only the prototype ring', async () => {
  const view = await render(
    <PdfViewer
      document={fakeDocument()}
      initialZoom={100}
      citationAnchor={{
        page: 1,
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

  // The canvas is a bitmap, so the highlight remains an overlay. Multiply
  // makes the tokenized constant tint act like a transparent highlighter on
  // the white paper: white becomes the pink tint while black glyphs stay
  // black. The primary token is stable across themes because the paper is
  // white in both themes.
  expect(highlight.className).toContain('bg-primary/10');
  expect(highlight.className).not.toContain('#F7E6E8');
  expect(highlight.className).toContain('mix-blend-multiply');

  const keyframes = bracedBlock(
    globalsCss,
    /@keyframes\s+lexon-citeflash\s*\{/,
  );
  expect(keyframes).not.toMatch(/\bopacity\s*:/);
  expect(keyframes).not.toContain('rgba(179');
  expect(keyframes).toMatch(
    /0%,\s*55%\s*\{[^}]*box-shadow:\s*0 0 0 3\.5px color-mix\(in srgb, var\(--primary\) 80%, transparent\)/,
  );
  expect(keyframes).toMatch(
    /100%\s*\{[^}]*box-shadow:\s*0 0 0 1\.5px color-mix\(in srgb, var\(--primary\) 45%, transparent\)/,
  );

  // After the animation finishes with the default fill mode, the element
  // returns to this same settled ring rather than fading or disappearing.
  const flashRule = bracedBlock(globalsCss, /\.lexon-citeflash\s*\{/);
  expect(flashRule).toContain(
    'box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--primary) 45%, transparent);',
  );
  expect(flashRule).toContain('animation: lexon-citeflash 1.2s ease-out 3;');
  await view.unmount();
});

it('clips out-of-page highlight overflow to the paper bounds', async () => {
  const view = await render(
    <PdfViewer
      document={fakeDocument()}
      initialZoom={100}
      citationAnchor={{
        page: 1,
        bbox: { x: 590, y: 500, width: 80, height: 24 },
      }}
    />,
  );
  await settleUntil(
    () => view.container.querySelector('[data-citation-highlight]') !== null,
  );
  const highlight = view.container.querySelector(
    '[data-citation-highlight]',
  ) as HTMLElement;
  const clipFrame = highlight.parentElement;

  // The extraction bbox is page-space data, so nothing it paints may escape
  // the paper: over the dark viewer backdrop, multiply would otherwise turn
  // the overflow almost the same dark color as the backdrop itself.
  expect(clipFrame?.className).toContain('absolute');
  expect(clipFrame?.className).toContain('inset-0');
  expect(clipFrame?.className).toContain('overflow-hidden');
  expect(clipFrame?.contains(highlight)).toBe(true);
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
