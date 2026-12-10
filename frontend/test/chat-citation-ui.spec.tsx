import axe from 'axe-core';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type { ChatCitationData } from '@lexon/contracts';
import {
  CitationMarkdown,
  CitationPinProvider,
} from '../src/components/chat/citation-markdown';
import { render, settle } from './render';

const versionId = '123e4567-e89b-42d3-a456-426614174000';
const documentId = '223e4567-e89b-42d3-a456-426614174000';
const projectId = '323e4567-e89b-42d3-a456-426614174000';

function citation(overrides: Partial<ChatCitationData> = {}): ChatCitationData {
  return {
    citationId: 'message:1',
    chunkRef: { documentVersionId: versionId, chunkIndex: 0 },
    quote: 'Penjual menjamin bahwa objek perjanjian bebas dari sengketa',
    status: 'verified',
    tier: 1,
    ocrLowConfidence: false,
    anchor: { pageStart: 2, pageEnd: 2, paragraphStart: 3, paragraphEnd: 3 },
    position: 0,
    document: {
      documentId,
      projectId,
      title: 'Perjanjian Jual Beli Tanah.pdf',
    },
    ...overrides,
  } as ChatCitationData;
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

it('renders numbered citation pills at exact text offsets with punctuation glued to the pill', async () => {
  const source =
    'The seller guarantees that the land is clean. The certificate is registered.';
  const position = source.indexOf('clean') + 'clean'.length;
  const view = await render(
    <CitationMarkdown source={source} citations={[citation({ position })]} />,
  );

  const pill = view.container.querySelector('[data-citation-pill]');
  expect(pill).toBeTruthy();
  expect(pill?.textContent).toBe('1');
  expect(pill?.parentElement?.textContent).toBe('1.');
  expect(view.container.textContent).toContain('clean1. The certificate');
  await view.unmount();
});

it('renders multiple pills in order, including adjacent citations, without a streaming-only visual state', async () => {
  const source =
    'free of disputes, seizure, and encumbrances; the chain is consistent.';
  const first = source.indexOf('disputes') + 'disputes'.length;
  const second = source.indexOf('seizure') + 'seizure'.length;
  const third = source.indexOf('encumbrances') + 'encumbrances'.length;
  const view = await render(
    <CitationMarkdown
      source={source}
      citations={[
        citation({ citationId: 'm:1', position: first }),
        citation({
          citationId: 'm:2',
          position: second,
          status: 'unverified',
          tier: null,
        }),
        citation({ citationId: 'm:3', position: third }),
      ]}
    />,
  );

  const pills = [...view.container.querySelectorAll('[data-citation-pill]')];
  expect(pills.map((pill) => pill.textContent)).toEqual(['1', '2', '3']);
  expect(pills[1]?.hasAttribute('data-citation-unverified')).toBe(true);
  expect(pills[1]?.className).toContain('text-(--lexon-red-text)');
  await view.unmount();
});

it('opens a keyboard-focusable popover with title, reference, quote, verdict, and OCR warning', async () => {
  const source = 'The warranty is repeated in the deed.';
  const position = source.indexOf('deed') + 'deed'.length;
  const view = await render(
    <CitationMarkdown
      source={source}
      citations={[
        citation({
          position,
          ocrLowConfidence: true,
          anchor: {
            pageStart: 4,
            pageEnd: 4,
            paragraphStart: 2,
            paragraphEnd: 2,
          },
          document: {
            documentId,
            projectId,
            title: 'Akta jual beli 2009.tif',
          },
        }),
      ]}
    />,
  );
  const pill = view.container.querySelector('[data-citation-pill]')!;
  expect(pill.getAttribute('aria-label')).toContain('Citation 1');
  expect(pill.getAttribute('aria-expanded')).toBe('false');
  await click(pill);

  const popover = document.querySelector('[data-citation-popover]');
  expect(popover).toBeTruthy();
  expect(popover?.getAttribute('role')).toBe('dialog');
  expect(popover?.textContent).toContain('Akta jual beli 2009.tif');
  expect(popover?.textContent).toContain('Page 4 · paragraph 2');
  expect(popover?.textContent).toContain('Penjual menjamin');
  expect(popover?.textContent).toContain(
    'Verified — matches the document text',
  );
  expect(popover?.textContent).toContain('low-confidence OCR');
  expect(pill.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[data-citation-ocr-warning]')).toBeTruthy();
  const open = document.querySelector('.cp-title');
  expect(open?.getAttribute('aria-label')).toContain(
    'Open Akta jual beli 2009.tif',
  );
  await view.unmount();
});

it('places the popover below a mobile pill when that viewport space fits', async () => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const source = 'The warranty is repeated in the deed.';
  const position = source.indexOf('deed') + 'deed'.length;
  const view = await render(
    <CitationMarkdown source={source} citations={[citation({ position })]} />,
  );
  const wrap = view.container.querySelector<HTMLElement>(
    '[data-citation-index="1"]',
  )!;
  wrap.getBoundingClientRect = () =>
    ({
      left: 70,
      width: 18,
      top: 250,
      bottom: 270,
      right: 88,
      height: 20,
      x: 70,
      y: 250,
      toJSON: () => ({}),
    }) as DOMRect;

  await click(view.container.querySelector('[data-citation-pill]')!);

  const popover = document.querySelector<HTMLElement>(
    '[data-citation-popover]',
  );
  expect(popover).toBeTruthy();
  expect(popover?.style.top).toBe('276px');
  await view.unmount();
  vi.unstubAllGlobals();
});

it('draws the unverified verdict and check-the-source note', async () => {
  const source = 'The price is paid in three installments.';
  const position = source.indexOf('installments') + 'installments'.length;
  const view = await render(
    <CitationMarkdown
      source={source}
      citations={[citation({ position, status: 'unverified', tier: null })]}
    />,
  );
  await click(view.container.querySelector('[data-citation-pill]')!);
  expect(document.body.textContent).toContain('Unverified');
  expect(document.body.textContent).toContain(
    'This passage was not found in the document text — check the source before relying on it.',
  );
  expect(
    document.querySelector('[data-citation-unverified-note]'),
  ).toBeTruthy();
  await view.unmount();
});

it('renders a complete non-clickable popover for library citations without a project', async () => {
  // Library documents have no viewer route anywhere in the app yet (escalated
  // open item): the popover must still carry the full receipt — title,
  // reference, quote, verdict — with no dead click-through affordance.
  const source = 'The warranty is repeated in the deed.';
  const position = source.indexOf('deed') + 'deed'.length;
  const view = await render(
    <CitationMarkdown
      source={source}
      citations={[
        citation({
          position,
          document: {
            documentId,
            projectId: null,
            title: 'Kompilasi Hukum Islam.pdf',
          },
        }),
      ]}
    />,
  );
  await click(view.container.querySelector('[data-citation-pill]')!);

  const popover = document.querySelector('[data-citation-popover]')!;
  expect(popover.textContent).toContain('Kompilasi Hukum Islam.pdf');
  expect(popover.textContent).toContain('Page 2 · paragraph 3');
  expect(popover.textContent).toContain('Penjual menjamin');
  expect(popover.textContent).toContain('Verified — matches the document text');
  expect(popover.querySelector('a')).toBeNull();
  expect(popover.querySelector('[aria-label^="Open "]')).toBeNull();
  await view.unmount();
});

it('stays open when a real pointer hover precedes the click', async () => {
  const source = 'The seller guarantees clean title.';
  const position = source.indexOf('title') + 'title'.length;
  const view = await render(
    <CitationMarkdown source={source} citations={[citation({ position })]} />,
  );
  const pill = view.container.querySelector('[data-citation-pill]')!;
  await act(async () => {
    pill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  await settle();
  expect(pill.getAttribute('aria-expanded')).toBe('true');
  await click(pill);
  expect(pill.getAttribute('aria-expanded')).toBe('true');
  await act(async () => {
    pill.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
  });
  await settle();
  expect(pill.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[data-citation-popover]')).toBeTruthy();
  await view.unmount();
});

it('passes axe with a popover open in light and dark themes', async () => {
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark);
    const source = 'The seller guarantees clean title.';
    const position = source.indexOf('title') + 'title'.length;
    const view = await render(
      <CitationMarkdown source={source} citations={[citation({ position })]} />,
    );
    await click(view.container.querySelector('[data-citation-pill]')!);
    const results = await axe.run(document.body, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    expect(results.violations, JSON.stringify(results.violations)).toEqual([]);
    await view.unmount();
  }
  document.documentElement.classList.remove('dark');
});

it('keeps a pinned popover open when the message markdown is rebuilt underneath it', async () => {
  // F8 browser-e2e CI reproduction: while a run terminalizes, the canonical
  // reconcile rebuilds the assistant message parts in canonical order — the
  // streamed index-keyed text part shifts key, React remounts the markdown
  // subtree, and component-local popover state dies roughly a second after
  // the user clicked the pill. Pin state is user intent and has to live
  // above the rebuild.
  const source = 'The seller guarantees clean title.';
  const position = source.indexOf('title') + 'title'.length;
  const citations = [citation({ position })];
  // The production shape: the pin store lives in the thread above the
  // message parts, so the reconcile's key shift remounts the markdown but
  // not the store.
  const tree = (key: number) => (
    <CitationPinProvider>
      <CitationMarkdown key={key} source={source} citations={citations} />
    </CitationPinProvider>
  );
  const view = await render(tree(0));
  await click(view.container.querySelector('[data-citation-pill]')!);
  expect(document.querySelector('[data-citation-popover]')).toBeTruthy();
  // The terminal reconcile: identical markdown content, new component
  // instance identities — a remount, not a re-render.
  await view.rerender(tree(1));
  const popover = document.querySelector('[data-citation-popover]');
  expect(popover).toBeTruthy();
  expect(popover?.textContent).toContain('Perjanjian Jual Beli Tanah.pdf');
  await view.unmount();
});
