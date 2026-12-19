// F7 task 12 / prototype r19 — the PDF viewer chrome: first/previous/
// page-of/next/last navigation, zoom out/percent/zoom in/fit-width,
// keyboard navigation, and the low-text notice. The pdfjs layer is
// injectable: specs drive a fake document proxy and never render a real
// PDF. A static guard asserts PDFScriptingManager never appears in
// product code — PDF JavaScript must never execute.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { PdfViewer } from '../src/components/matters/documents/pdf-viewer';
import type { PdfDocumentHandle } from '../src/components/matters/documents/pdf-viewer';
import { render, settle, settleUntil } from './render';

// useIsMobile is module-mocked so specs control the resolution window
// directly: undefined reproduces the pre-effect first render honestly.
const mockIsMobile = { current: 'real' as boolean | undefined | 'real' };
vi.mock('../src/hooks/use-mobile', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/hooks/use-mobile')>();
  return {
    ...mod,
    useIsMobile: () =>
      mockIsMobile.current === 'real'
        ? mod.useIsMobile()
        : mockIsMobile.current,
  };
});

function fakeDocument(pageCount: number): PdfDocumentHandle {
  return {
    pageCount,
    renderPage: vi.fn(
      async (_pageNumber: number, canvas: HTMLCanvasElement, scale: number) => {
        canvas.dataset.rendered = 'true';
        canvas.dataset.scale = String(scale);
      },
    ),
    destroy: vi.fn(async () => undefined),
  };
}

function pressKey(target: HTMLElement | Document, key: string) {
  act(() => {
    (target as Document).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  });
}

function toolbarButton(
  view: { container: HTMLElement },
  label: RegExp | string,
) {
  return [...view.container.querySelectorAll('button')].find((el) =>
    typeof label === 'string'
      ? el.textContent?.trim() === label
      : label.test(el.getAttribute('aria-label') ?? el.textContent ?? ''),
  );
}

function pageValue(view: { container: HTMLElement }) {
  return (
    view.container.querySelector(
      'input[aria-label="Page number"]',
    ) as HTMLInputElement | null
  )?.value;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('renders the page-of indicator and navigates with next/previous/first/last', async () => {
  const document3 = fakeDocument(3);
  const view = await render(<PdfViewer document={document3} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 3'));
  expect(pageValue(view)).toBe('1');
  const next = toolbarButton(view, /next/i)!;
  expect(next, 'next button').toBeTruthy();
  next.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(pageValue(view)).toBe('2');
  const last = toolbarButton(view, /last/i)!;
  last.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(pageValue(view)).toBe('3');
  const first = toolbarButton(view, /first/i)!;
  first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(pageValue(view)).toBe('1');
  const prev = toolbarButton(view, /previous|prev/i)!;
  expect(prev).toBeTruthy();
  // At the first page previous is disabled.
  expect((prev as HTMLButtonElement).disabled).toBe(true);
  await view.unmount();
});

it('the page input jumps to a typed page', async () => {
  const doc = fakeDocument(10);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 10'));
  const input = view.container.querySelector(
    'input[aria-label="Page number"]',
  ) as HTMLInputElement | null;
  expect(input, 'page input renders').toBeTruthy();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    setter.call(input, '4');
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    input!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  await settle();
  expect(pageValue(view)).toBe('4');
  await view.unmount();
});

it('zoom in/out updates the percent readout and fit-width resets it', async () => {
  const doc = fakeDocument(2);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 2'));
  const text = () => view.container.textContent ?? '';
  expect(text()).toMatch(/100\s?%/);
  const zoomIn = toolbarButton(view, /zoom in/i)!;
  zoomIn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(text()).not.toMatch(/100\s?%/);
  expect(text()).toMatch(/1\d\d\s?%|2\d\d\s?%/);
  const zoomOut = toolbarButton(view, /zoom out/i)!;
  zoomOut.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  const fitWidth = toolbarButton(view, /fit width/i)!;
  fitWidth.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  expect(text()).toMatch(/fit width/i);
  await view.unmount();
});

it('arrow keys navigate only while the viewer region has focus', async () => {
  const doc = fakeDocument(3);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 3'));
  // Outside the viewer the keys keep their normal page meaning.
  pressKey(view.container.ownerDocument, 'ArrowRight');
  await settle();
  expect(pageValue(view)).toBe('1');
  const region = view.container.querySelector(
    '[aria-label="Document pages"]',
  ) as HTMLElement;
  expect(region, 'viewer scroll region').toBeTruthy();
  pressKey(region, 'ArrowRight');
  await settle();
  expect(pageValue(view)).toBe('2');
  pressKey(region, 'ArrowLeft');
  await settle();
  expect(pageValue(view)).toBe('1');
  // Editable content keeps its native caret behavior.
  const input = view.container.querySelector(
    'input[aria-label="Page number"]',
  ) as HTMLElement;
  pressKey(input, 'ArrowRight');
  await settle();
  expect(pageValue(view)).toBe('1');
  await view.unmount();
});

it('renders the low-text notice naming the page count', async () => {
  const doc = fakeDocument(5);
  const view = await render(
    <PdfViewer document={doc} initialPage={1} lowTextPages={[2, 4, 5]} />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 5'));
  expect(view.container.textContent).toMatch(/no text on 3 pages/i);
  await view.unmount();
});

it('renders no desktop-default chrome while the mobile breakpoint is unresolved', async () => {
  // Regression evidence for the fit-width first-paint race: useIsMobile
  // resolves in an effect after mount. While unresolved the viewer must not
  // present zoom=100 chrome or fire a scale-1 paint on what may be a
  // phone-width viewport — the intermittent documents.spec.ts geometry
  // failure measured exactly that leak (canvas at the 612pt letter width).
  // The hook returning undefined IS the unresolved window, honestly
  // represented; desktop resolution is a distinct boolean.
  const doc = fakeDocument(2);
  mockIsMobile.current = undefined;
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settle();
  expect(view.container.textContent ?? '').not.toContain('100%');
  expect(vi.mocked(doc.renderPage).mock.calls).toHaveLength(0);
  mockIsMobile.current = 'real';
  await view.unmount();
});

it('paints fit-width once the mobile breakpoint resolves', async () => {
  mockIsMobile.current = true;
  const doc = fakeDocument(2);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settle();
  // Mobile resolution must never produce a 100% readout.
  expect(view.container.textContent ?? '').not.toContain('100%');
  expect(view.container.textContent ?? '').toMatch(/fit width/i);
  mockIsMobile.current = 'real';
  await view.unmount();
});

it('renders the page into a canvas through the document handle', async () => {
  const doc = fakeDocument(1);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.querySelector('canvas') !== null);
  expect(vi.mocked(doc.renderPage).mock.calls.length).toBeGreaterThan(0);
  await view.unmount();
});

it('navigation controls carry accessible names', async () => {
  const doc = fakeDocument(2);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 2'));
  for (const pattern of [/first/i, /previous|prev/i, /next/i, /last/i]) {
    const button = toolbarButton(view, pattern);
    expect(button, `button ${pattern}`).toBeTruthy();
    const name =
      button!.getAttribute('aria-label') ?? button!.textContent ?? '';
    expect(name.trim().length).toBeGreaterThan(0);
  }
  await view.unmount();
});

it('fit-width computes the scale from the container width and the page width', async () => {
  // The honest fit-width: page natural width 612, container 306 → scale 0.5
  // (never the hardcoded 1.5 stub).
  const doc = fakeDocument(3);
  doc.pageSize = vi.fn(async () => ({ width: 600, height: 800 }));
  const view = await render(
    <PdfViewer document={doc} initialPage={1} initialZoom="fit-width" />,
  );
  // Fit-width measures the stable outer root — never the shrink-to-fit
  // document column, whose width would circularly depend on the canvas.
  const root = view.container.firstElementChild as HTMLElement;
  Object.defineProperty(root, 'clientWidth', {
    value: 332,
    configurable: true,
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await settleUntil(() => {
    const canvas = view.container.querySelector('canvas');
    return canvas?.dataset.scale === '0.5';
  });
  const canvas = view.container.querySelector('canvas')!;
  expect(Number(canvas.dataset.scale)).toBeCloseTo(0.5, 2);
});

it('serializes renders per canvas — never overlapping, stale generations never paint', async () => {
  // RED evidence for the capture defect: the pre-fix effect fired renderPage
  // at scale 1 on mount and again at the corrected fit scale, overlapping on
  // the same canvas — pdf.js cannot paint concurrently to one canvas and the
  // losing render left a cleared black bitmap. This test drives exactly that
  // sequence: mount unmeasured, then resolve measurements so the scale
  // corrects mid-flight. maxInFlight must never exceed 1 and the final paint
  // must carry the settled fit scale.
  let inFlight = 0;
  let maxInFlight = 0;
  const paintedScales: number[] = [];
  const doc = fakeDocument(2);
  doc.pageSize = vi.fn(async () => ({ width: 600, height: 800 }));
  doc.renderPage = vi.fn(
    async (_page: number, canvas: HTMLCanvasElement, scale: number) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Slow enough that an overlapping second invocation would land
      // before this one settles.
      await new Promise((resolve) => setTimeout(resolve, 25));
      inFlight -= 1;
      paintedScales.push(scale);
      canvas.dataset.rendered = 'true';
      canvas.dataset.scale = String(scale);
    },
  );
  const view = await render(
    <PdfViewer document={doc} initialPage={1} initialZoom="fit-width" />,
  );
  const root = view.container.firstElementChild as HTMLElement;
  Object.defineProperty(root, 'clientWidth', {
    value: 332,
    configurable: true,
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await settleUntil(() => {
    const canvas = view.container.querySelector('canvas');
    return (
      canvas?.dataset.rendered === 'true' && canvas.dataset.scale === '0.5'
    );
  });
  expect(maxInFlight).toBe(1);
  // And the settled paint is the honest fit scale — never the scale-1 stub.
  expect(paintedScales.at(-1)).toBeCloseTo(0.5, 2);
  await view.unmount();
});

it('mobile viewports default to fit-width, desktop to 100%', async () => {
  const doc = fakeDocument(2);
  doc.pageSize = vi.fn(async () => ({ width: 612, height: 792 }));
  const mobile = await render(
    <PdfViewer document={doc} initialPage={1} isMobile />,
  );
  // Fit-width requires honestly measurable geometry; jsdom reports zero
  // clientWidth, so mock the stable outer root and notify the resize listener.
  const root = mobile.container.firstElementChild as HTMLElement;
  Object.defineProperty(root, 'clientWidth', {
    value: 332,
    configurable: true,
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await settleUntil(
    () => mobile.container.querySelector('canvas')?.dataset.rendered === 'true',
  );
  // The toggle is the only button carrying aria-pressed — the readout's
  // accessible name now also contains the mode words, so match precisely.
  expect(
    mobile.container
      .querySelector('button[aria-pressed]')
      ?.getAttribute('aria-pressed'),
  ).toBe('true');
  const desktop = await render(
    <PdfViewer document={doc} initialPage={1} isMobile={false} />,
  );
  await settleUntil(
    () =>
      desktop.container.querySelector('canvas')?.dataset.rendered === 'true',
  );
  expect(
    toolbarButton(desktop, /fit width/i)?.getAttribute('aria-pressed'),
  ).not.toBe('true');
  expect(desktop.container.textContent).toContain('100%');
});

it('resolves fit-width through the real useIsMobile hook, no prop injection', async () => {
  // Regression coverage for the production latch bug: useIsMobile resolves
  // in an effect after mount, so a useState initializer would capture the
  // desktop default on first render forever. No isMobile prop here — the
  // hook is the only signal, exactly as in production.
  const widthSpy = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
  try {
    const doc = fakeDocument(3);
    const rendered = await render(<PdfViewer document={doc} initialPage={1} />);
    await settleUntil(
      () => rendered.container.querySelector('[aria-pressed="true"]') !== null,
    );
    const readout = rendered.container.querySelector(
      '[aria-label*="reset zoom to 100%"]',
    );
    expect(readout?.textContent).toBe('Fit width');
  } finally {
    widthSpy.mockRestore();
  }
});

it('invalid page numbers explain themselves inline instead of jumping silently', async () => {
  const doc = fakeDocument(10);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 10'));
  const input = view.container.querySelector(
    'input[aria-label="Page number"]',
  ) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, '99');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  await settle();
  expect(pageValue(view)).toBe('1');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(view.container.textContent).toMatch(/enter a page from 1 to 10/i);
  await view.unmount();
});

it('a failed page paint becomes a retryable error state instead of a blank canvas', async () => {
  const doc = fakeDocument(2);
  doc.renderPage = vi.fn(async () => {
    throw new Error('paint failed');
  });
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() =>
    /could not be rendered/i.test(view.container.textContent ?? ''),
  );
  expect(view.container.textContent).toMatch(/try again/i);
  doc.renderPage = vi.fn(async (_page, canvas) => {
    canvas.dataset.rendered = 'true';
  });
  const retry = [...view.container.querySelectorAll('button')].find((el) =>
    /try again/i.test(el.textContent ?? ''),
  )!;
  retry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settleUntil(
    () => view.container.querySelector('canvas')?.dataset.rendered === 'true',
  );
  expect(view.container.textContent).not.toMatch(/could not be rendered/i);
  await view.unmount();
});

it('exposes the page text as a semantic reading alternative to the canvas', async () => {
  const doc = fakeDocument(1);
  doc.pageText = vi.fn(async () => 'Clause 4.2 Payment terms');
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('Clause 4.2 Payment terms'),
  );
  const textRegion = view.container.querySelector(
    '[data-slot="pdf-text-alternative"]',
  );
  expect(textRegion?.textContent).toContain('Clause 4.2 Payment terms');
  await view.unmount();
});


it('fit-width observes the viewer container itself, not only window resize', async () => {
  const observed: Element[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const doc = fakeDocument(2);
  doc.pageSize = vi.fn(async () => ({ width: 600, height: 800 }));
  const view = await render(
    <PdfViewer document={doc} initialPage={1} initialZoom="fit-width" />,
  );
  await settle();
  expect(observed).toContain(view.container.firstElementChild);
  await view.unmount();
});

it('toolbar controls use the standard icon size and expose shortcut tooltips', async () => {
  const doc = fakeDocument(3);
  const view = await render(<PdfViewer document={doc} initialPage={1} />);
  await settleUntil(() => view.container.textContent!.includes('/ 3'));
  const next = toolbarButton(view, /^next page/i)!;
  const previous = toolbarButton(view, /^previous page/i)!;
  expect(next.className).not.toContain('size-7');
  expect(previous.className).not.toContain('size-7');
  act(() => next.focus());
  await settleUntil(
    () => document.body.textContent?.includes('Next page') === true,
  );
  expect(document.body.textContent).toMatch(/Next page.*→/s);
  await view.unmount();
});

it('low-confidence page lists use compact ranges instead of repeated and', async () => {
  const doc = fakeDocument(10);
  const view = await render(
    <PdfViewer
      document={doc}
      initialPage={1}
      ocrNotice={{ kind: 'lowconf', pages: [1, 2, 3, 5, 8] }}
    />,
  );
  await settleUntil(() => view.container.textContent!.includes('/ 10'));
  expect(view.container.textContent).toContain('pages 1–3, 5, and 8');
  expect(view.container.textContent).not.toContain('1 and 2 and 3');
  await view.unmount();
});
