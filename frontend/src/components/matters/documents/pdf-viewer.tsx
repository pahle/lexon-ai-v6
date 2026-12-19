// F7 task 12 / prototype r19 — the PDF viewer chrome: first/previous/
// page-of/next/last navigation, zoom out/percent/zoom in/fit-width,
// keyboard navigation, and the low-text notice. The pdfjs layer is
// isolated behind PdfDocumentHandle — the production loader renders
// through pdfjs-dist canvas-only, never constructing a scripting
// manager, so no PDF JavaScript can execute. Specs inject a fake handle
// and never render a real PDF.
'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FC,
  type ReactNode,
} from 'react';
import {
  ChevronFirstIcon,
  ChevronLastIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  Loader2Icon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useIsMobile } from '@/hooks/use-mobile';

export interface PdfDocumentHandle {
  readonly pageCount: number;
  renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<void>;
  /** Natural page dimensions at scale 1 — fit-width divides the container
   * width by this width. Optional: without it fit-width falls back to 100%. */
  pageSize?(pageNumber: number): Promise<{ width: number; height: number }>;
  /** Reading-order text for the semantic alternative to the canvas. */
  pageText?(pageNumber: number): Promise<string>;
  destroy(): Promise<void>;
}

const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 300, 400];

/** Compact legal-page references: consecutive pages collapse to ranges and
 * long enumerations use commas rather than a chain of “and”. */
export function formatPageList(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let index = 0; index < sorted.length; ) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1)
      end += 1;
    parts.push(
      end > index ? `${sorted[index]}–${sorted[end]}` : `${sorted[index]}`,
    );
    index = end + 1;
  }
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
}

/** Icon-only viewer controls carry both an accessible name and visible
 * shortcut/help copy; the shared 32px icon size is the densest allowed. */
const ViewerIconButton: FC<
  ComponentProps<typeof Button> & {
    label: string;
    shortcut?: string;
    children: ReactNode;
  }
> = ({ label, shortcut, children, ...props }) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={label}
          {...props}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent>
      {label}
      {shortcut ? (
        <>
          {' '}
          <kbd data-slot="kbd" className="text-background/80">
            {shortcut}
          </kbd>
        </>
      ) : null}
    </TooltipContent>
  </Tooltip>
);

// F7.1 task 13 / prototype r20 — the OCR notices the viewer chrome carries.
// running: progress while scanned pages are read; lowconf: pages named with
// the citation-verify warning; not-read: unreadable pages with composed
// counts. Copy verbatim from r20 — the viewer never paraphrases it.
export type PdfOcrNotice =
  | { readonly kind: 'running'; readonly done: number; readonly total: number }
  | { readonly kind: 'lowconf'; readonly pages: readonly number[] }
  | {
      readonly kind: 'not-read';
      readonly failedPages: number;
      readonly overLimitPages: number;
    };

export const PdfViewer: FC<{
  document: PdfDocumentHandle;
  initialPage?: number;
  lowTextPages?: readonly number[];
  /** Explicit initial zoom — defaults to fit-width on mobile viewports and
   * 100% on desktop, matching the prototype's per-form-factor default. */
  initialZoom?: number | 'fit-width';
  /** Test seam for the viewport width decision. */
  isMobile?: boolean;
  /** r20 OCR notices — one or several; they stack above the stage. */
  ocrNotice?: PdfOcrNotice | readonly PdfOcrNotice[];
  /** Editor retry wiring for the not-read notice; absent for viewers. */
  onRetryOcr?: () => void;
  /** r20 fidelity notice for a Word rendition view. */
  renditionNotice?: boolean;
  /** Single-image chrome replaces the page navigation for one-page images. */
  singleImage?: boolean;
  /** F8 r22 citation deep link: page plus the extraction-space bounding box. */
  citationAnchor?: {
    readonly page: number;
    readonly bbox: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    } | null;
  };
}> = ({
  document: doc,
  initialPage = 1,
  lowTextPages = [],
  initialZoom,
  isMobile: isMobileProp,
  ocrNotice,
  onRetryOcr,
  renditionNotice = false,
  singleImage = false,
  citationAnchor,
}) => {
  const isMobileHook = useIsMobile();
  const isMobile = isMobileProp ?? isMobileHook;
  const [pageNumber, setPageNumber] = useState(
    Math.min(Math.max(1, citationAnchor?.page ?? initialPage), doc.pageCount),
  );
  // Zoom is either a percentage or fit-width (scale computed from the
  // container and the page's natural width — the readout names the mode).
  // The default must be derived, never latched: useIsMobile resolves in an
  // effect after mount, so an initializer would capture the desktop default
  // on the first render and keep it forever. Until the user picks a zoom
  // the mode follows the viewport; an explicit choice sticks.
  const [zoomChoice, setZoomChoice] = useState<
    number | 'fit-width' | undefined
  >(initialZoom);
  const zoom = zoomChoice ?? (isMobile ? 'fit-width' : 100);
  const setZoom = (
    next:
      | number
      | 'fit-width'
      | ((current: number | 'fit-width') => number | 'fit-width'),
  ) => setZoomChoice(typeof next === 'function' ? next(zoom) : next);
  const [draftPage, setDraftPage] = useState(String(pageNumber));
  const [pageInputError, setPageInputError] = useState(false);
  const [paintFailed, setPaintFailed] = useState(false);
  const [paintRetry, setPaintRetry] = useState(0);
  const [pageText, setPageText] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [pageWidth, setPageWidth] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);

  useEffect(() => {
    setDraftPage(String(pageNumber));
  }, [pageNumber]);

  // The fit-width scale is honest geometry: container width divided by the
  // page's natural width (the horizontal padding is part of the layout, so
  // subtract it). Unmeasurable environments fall back to 100%.
  useEffect(() => {
    const measure = () => {
      const el = rootRef.current;
      if (el) setContainerWidth(Math.max(0, el.clientWidth - 32));
    };
    measure();
    const el = rootRef.current;
    const observer =
      el && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(measure)
        : null;
    if (el && observer) observer.observe(el);
    // Window resize remains a fallback for jsdom and older embedded webviews;
    // the observer is what follows sidebar/panel layout changes.
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
    // isMobile in the deps: the unresolved window renders null, so the root
    // element only exists after resolution — the measurement must re-run
    // then or fit-width never gets its container width.
  }, [isMobile]);

  useEffect(() => {
    if (!doc.pageSize) return;
    let cancelled = false;
    void doc.pageSize(pageNumber).then((size) => {
      if (!cancelled) {
        setPageWidth(size.width);
        setPageHeight(size.height);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber]);

  const scale =
    zoom === 'fit-width'
      ? containerWidth > 0 && pageWidth > 0
        ? containerWidth / pageWidth
        : 1
      : zoom / 100;

  // Renders serialize per canvas: pdf.js cannot paint two render tasks to the
  // same canvas concurrently — an overlap corrupts the bitmap and the loser
  // leaves a cleared black canvas (the mobile capture defect). The generation
  // counter additionally drops stale paints, and fit-width never renders
  // before both geometry inputs have resolved (a scale-1-then-fit double
  // render is exactly the race this guards).
  const renderChain = useRef<Promise<unknown>>(Promise.resolve());
  const renderGen = useRef(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (zoom === 'fit-width' && (containerWidth <= 0 || pageWidth <= 0)) return;
    // No paint while the breakpoint is unresolved — the resolution re-render
    // re-fires this effect with the correct zoom, and no scale-1 task is
    // ever scheduled on a phone-width viewport.
    if (isMobile === undefined) return;
    const gen = ++renderGen.current;
    const task = renderChain.current.then(async () => {
      if (gen !== renderGen.current) return;
      try {
        await doc.renderPage(pageNumber, canvas, scale);
        if (gen === renderGen.current) setPaintFailed(false);
      } catch {
        // A failed paint is a retryable viewer error, never a silently
        // blank canvas (the document itself may still be healthy).
        if (gen === renderGen.current) setPaintFailed(true);
      }
    });
    renderChain.current = task.catch(() => undefined);
    return () => {
      if (gen === renderGen.current) renderGen.current += 1;
    };
  }, [
    doc,
    pageNumber,
    scale,
    zoom,
    containerWidth,
    pageWidth,
    isMobile,
    paintRetry,
  ]);

  const goTo = useCallback(
    (page: number) => {
      setPageNumber(Math.min(Math.max(1, page), doc.pageCount));
    },
    [doc.pageCount],
  );

  useEffect(() => {
    if (!doc.pageText) {
      setPageText(null);
      return;
    }
    let cancelled = false;
    setPageText(null);
    void doc.pageText(pageNumber).then(
      (text) => {
        if (!cancelled) setPageText(text);
      },
      () => {
        if (!cancelled) setPageText('');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber]);

  const onViewerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, button, [contenteditable="true"]',
      )
    )
      return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setPageNumber((page) => Math.min(page + 1, doc.pageCount));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setPageNumber((page) => Math.max(page - 1, 1));
    }
  };

  useEffect(() => {
    return () => {
      void doc.destroy();
    };
  }, [doc]);

  const zoomStep = (direction: 1 | -1) => {
    setZoom((current) => {
      const percent =
        current === 'fit-width' ? Math.round(scale * 100) : (current as number);
      const index = ZOOM_STEPS.findIndex((step) => step >= percent);
      const next =
        ZOOM_STEPS[
          Math.min(
            ZOOM_STEPS.length - 1,
            Math.max(
              0,
              (index === -1 ? ZOOM_STEPS.length - 1 : index) + direction,
            ),
          )
        ]!;
      return next;
    });
  };

  // Never render while the viewport breakpoint is unresolved: the first
  // synchronous render would derive zoom=100 on what may be a phone-width
  // viewport, flashing desktop chrome and firing a scale-1 paint before the
  // correct fit-width render. The window is one effect tick — waiting costs
  // nothing, the wrong first paint costs a cropped flash.
  if (isMobile === undefined) return null;

  const citationBox =
    citationAnchor?.bbox && citationAnchor.page === pageNumber
      ? {
          left: citationAnchor.bbox.x * scale,
          top:
            pageHeight > 0
              ? (pageHeight -
                  citationAnchor.bbox.y -
                  citationAnchor.bbox.height) *
                scale
              : 0,
          width: citationAnchor.bbox.width * scale,
          height: citationAnchor.bbox.height * scale,
        }
      : null;

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 w-full flex-col items-center"
    >
      <div className="flex h-full min-h-0 w-fit max-w-full flex-col">
        <div
          className="border-border flex flex-wrap items-center gap-2.5 border-b px-4 py-2"
          role="toolbar"
          aria-label="PDF navigation"
        >
          {singleImage ? (
            <span className="text-muted-foreground inline-flex items-center gap-1 px-2 text-[13px]">
              Single image
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <ViewerIconButton
                label="First page"
                disabled={pageNumber <= 1}
                onClick={() => goTo(1)}
              >
                <ChevronFirstIcon className="size-4" aria-hidden />
              </ViewerIconButton>
              <ViewerIconButton
                label="Previous page"
                shortcut="←"
                disabled={pageNumber <= 1}
                onClick={() => goTo(pageNumber - 1)}
              >
                <ChevronLeftIcon className="size-4" aria-hidden />
              </ViewerIconButton>
              <span className="text-muted-foreground flex items-center gap-1 text-[13px] tabular-nums">
                <Input
                  type="number"
                  min={1}
                  max={doc.pageCount}
                  aria-label="Page number"
                  aria-invalid={pageInputError || undefined}
                  value={draftPage}
                  onChange={(event) => {
                    setDraftPage(event.target.value);
                    setPageInputError(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    const target = Number.parseInt(draftPage, 10);
                    if (
                      Number.isNaN(target) ||
                      target < 1 ||
                      target > doc.pageCount
                    ) {
                      setPageInputError(true);
                      setDraftPage(String(pageNumber));
                      return;
                    }
                    setPageInputError(false);
                    goTo(target);
                  }}
                  onBlur={() => {
                    setDraftPage(String(pageNumber));
                    setPageInputError(false);
                  }}
                  className="h-7 w-12 rounded-md px-1.5 text-center text-[13px] tabular-nums"
                />
                / {doc.pageCount}
              </span>
              <ViewerIconButton
                label="Next page"
                shortcut="→"
                disabled={pageNumber >= doc.pageCount}
                onClick={() => goTo(pageNumber + 1)}
              >
                <ChevronRightIcon className="size-4" aria-hidden />
              </ViewerIconButton>
              <ViewerIconButton
                label="Last page"
                disabled={pageNumber >= doc.pageCount}
                onClick={() => goTo(doc.pageCount)}
              >
                <ChevronLastIcon className="size-4" aria-hidden />
              </ViewerIconButton>
            </span>
          )}
          <span className="flex-1" aria-hidden />
          <span className="inline-flex items-center gap-1">
            <ViewerIconButton label="Zoom out" onClick={() => zoomStep(-1)}>
              <ZoomOutIcon className="size-4" aria-hidden />
            </ViewerIconButton>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 min-w-14 rounded px-1 text-[13px] tabular-nums"
                    aria-label={
                      zoom === 'fit-width'
                        ? 'Fit width — reset zoom to 100%'
                        : `${zoom}% — reset zoom to 100%`
                    }
                    onClick={() => setZoom(100)}
                  />
                }
              >
                {zoom === 'fit-width' ? 'Fit width' : `${zoom}%`}
              </TooltipTrigger>
              <TooltipContent>Reset zoom to 100%</TooltipContent>
            </Tooltip>
            <ViewerIconButton label="Zoom in" onClick={() => zoomStep(1)}>
              <ZoomInIcon className="size-4" aria-hidden />
            </ViewerIconButton>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Fit width"
              aria-pressed={zoom === 'fit-width'}
              onClick={() => setZoom('fit-width')}
            >
              Fit width
            </Button>
          </span>
          {pageInputError ? (
            <p className="text-destructive w-full text-xs" role="alert">
              Enter a page from 1 to {doc.pageCount}.
            </p>
          ) : null}
        </div>
        {renditionNotice && (
          <div
            data-rendition-notice
            className="border-border text-muted-foreground mx-4 mt-2.5 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px]"
          >
            <CircleAlertIcon className="size-3.5" aria-hidden />
            <span className="flex-1">
              Preview rendition — layout may differ slightly from the original
              Word file. Download gives you the original .docx.
            </span>
          </div>
        )}
        {(ocrNotice === undefined
          ? []
          : Array.isArray(ocrNotice)
            ? ocrNotice
            : [ocrNotice]
        ).map((notice) => {
          if (notice.kind === 'running')
            return (
              <div
                key="running"
                data-ocr-progress
                className="border-border text-muted-foreground mx-4 mt-2.5 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px]"
              >
                <span className="flex-1">
                  Reading scanned pages — {notice.done} of {notice.total}. Text
                  becomes searchable as pages finish; the document is already
                  usable.
                </span>
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              </div>
            );
          if (notice.kind === 'lowconf')
            return (
              <div
                key="lowconf"
                data-ocr-lowconf-notice
                className="border-border text-muted-foreground mx-4 mt-2.5 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px]"
              >
                <CircleAlertIcon className="size-3.5" aria-hidden />
                <span className="flex-1">
                  Text on {notice.pages.length === 1 ? 'page' : 'pages'}{' '}
                  {formatPageList(notice.pages)} was read with low confidence —
                  verify citations against the scan. All pages are searchable.
                </span>
              </div>
            );
          const totalUnread = notice.failedPages + notice.overLimitPages;
          if (totalUnread <= 0) return null;
          const clauses: string[] = [];
          if (notice.failedPages > 0)
            clauses.push(
              `OCR failed on ${notice.failedPages} page${notice.failedPages === 1 ? '' : 's'}`,
            );
          if (notice.overLimitPages > 0)
            clauses.push(
              `${notice.overLimitPages} ${notice.overLimitPages === 1 ? 'is' : 'are'} over the 500-page OCR limit`,
            );
          return (
            <div
              key="not-read"
              data-ocr-notread
              className="border-border text-muted-foreground mx-4 mt-2.5 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px]"
            >
              <CircleAlertIcon className="size-3.5" aria-hidden />
              <span className="flex-1">
                {totalUnread} scanned page{totalUnread === 1 ? '' : 's'}{' '}
                couldn&apos;t be read: {clauses.join(' and ')}. Their text
                isn&apos;t searchable.
              </span>
              {onRetryOcr ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onRetryOcr}
                >
                  Retry OCR
                </Button>
              ) : null}
            </div>
          );
        })}
        {lowTextPages.length > 0 && (
          <div className="border-border text-muted-foreground mx-4 mt-2.5 flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[13px]">
            <CircleAlertIcon className="size-3.5" aria-hidden />
            No text on {lowTextPages.length}{' '}
            {lowTextPages.length === 1 ? 'page' : 'pages'} of this document —
            scanned pages are not searchable yet.
          </div>
        )}
        <div
          ref={scrollRef}
          data-slot="pdf-scroll"
          className="bg-muted/40 flex flex-1 items-start justify-center overflow-auto px-4 pt-5 pb-8"
          tabIndex={0}
          role="region"
          aria-label="Document pages"
          aria-keyshortcuts="ArrowLeft ArrowRight"
          onKeyDown={onViewerKeyDown}
        >
          <div
            className="flex flex-col items-center gap-1.5"
            {...(singleImage ? { 'data-image-page': '' } : {})}
          >
            <div className="relative">
              <canvas
                ref={canvasRef}
                aria-label={`Page ${pageNumber}`}
                className="border-border border bg-white shadow-sm"
              />
              {citationBox ? (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <span
                    data-citation-highlight
                    aria-hidden="true"
                    className="lexon-citeflash pointer-events-none absolute rounded-[3px] border-0 bg-primary/10 px-px shadow-[0_0_0_1.5px_var(--primary)] mix-blend-multiply motion-reduce:animate-none"
                    style={{
                      left: `${citationBox.left}px`,
                      top: `${citationBox.top}px`,
                      width: `${citationBox.width}px`,
                      height: `${citationBox.height}px`,
                    }}
                  />
                </div>
              ) : null}
            </div>
            {paintFailed ? (
              <div
                role="alert"
                className="border-border bg-background flex max-w-md flex-col items-center gap-2 rounded-[10px] border px-4 py-3 text-center text-sm"
              >
                <span>This page could not be rendered.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPaintFailed(false);
                    setPaintRetry((count) => count + 1);
                  }}
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {doc.pageText ? (
              <details
                data-slot="pdf-text-alternative"
                className="border-border bg-background w-full max-w-2xl rounded-[10px] border px-3 py-2 text-sm"
              >
                <summary className="cursor-pointer font-medium">
                  Text version of page {pageNumber}
                </summary>
                <div className="mt-2 whitespace-pre-wrap leading-[1.55]">
                  {pageText === null
                    ? 'Extracting the page text…'
                    : pageText || 'No readable text is available on this page.'}
                </div>
              </details>
            ) : null}
            {(ocrNotice === undefined
              ? []
              : Array.isArray(ocrNotice)
                ? ocrNotice
                : [ocrNotice]
            ).some(
              (notice) =>
                notice.kind === 'lowconf' && notice.pages.includes(pageNumber),
            ) && (
              <div
                data-lowconf-page
                className="text-muted-foreground flex items-center gap-1.5 text-xs"
              >
                <CircleAlertIcon className="size-3" aria-hidden />
                Text on this page was read with low confidence — verify
                citations against the scan.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Production loader — pdfjs canvas rendering only. The worker entry is
 * the bundler-aware webpack.mjs so no workerSrc wiring is needed, and no
 * scripting manager is ever constructed, so PDF JavaScript cannot run. */
export async function loadPdfDocument(src: string): Promise<PdfDocumentHandle> {
  const pdfjs = await import('pdfjs-dist/webpack.mjs');
  const loadingTask = pdfjs.getDocument({ url: src });
  const pdf = await loadingTask.promise;
  return {
    pageCount: pdf.numPages,
    async pageSize(pageNumber) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      return { width: viewport.width, height: viewport.height };
    },
    async pageText(pageNumber) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      return content.items
        .map((item) =>
          'str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '',
        )
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    },
    async renderPage(pageNumber, canvas, scale) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      const outputScale = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      await page.render({
        canvas,
        ...(outputScale !== 1
          ? { transform: [outputScale, 0, 0, outputScale, 0, 0] }
          : {}),
        viewport,
      }).promise;
    },
    async destroy() {
      // v6: destruction belongs to the loading task, not the proxy.
      await loadingTask.destroy();
    },
  };
}
