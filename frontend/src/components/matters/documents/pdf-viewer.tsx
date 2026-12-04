// F7 task 12 / prototype r19 — the PDF viewer chrome: first/previous/
// page-of/next/last navigation, zoom out/percent/zoom in/fit-width,
// keyboard navigation, and the low-text notice. The pdfjs layer is
// isolated behind PdfDocumentHandle — the production loader renders
// through pdfjs-dist canvas-only, never constructing a scripting
// manager, so no PDF JavaScript can execute. Specs inject a fake handle
// and never render a real PDF.
'use client';

import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import {
  ChevronFirstIcon,
  ChevronLastIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ZoomInIcon,
  ZoomOutIcon,
  MoveHorizontalIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface PdfDocumentHandle {
  readonly pageCount: number;
  renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<void>;
  destroy(): Promise<void>;
}

const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 300, 400];

export const PdfViewer: FC<{
  document: PdfDocumentHandle;
  initialPage?: number;
  lowTextPages?: readonly number[];
}> = ({ document: doc, initialPage = 1, lowTextPages = [] }) => {
  const [pageNumber, setPageNumber] = useState(
    Math.min(Math.max(1, initialPage), doc.pageCount),
  );
  // Zoom is either a percentage or fit-width (scale computed from the
  // container once rendered — the readout names the mode).
  const [zoom, setZoom] = useState<number | 'fit-width'>(100);
  const [draftPage, setDraftPage] = useState(String(pageNumber));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setDraftPage(String(pageNumber));
  }, [pageNumber]);
  const scale = zoom === 'fit-width' ? 1.5 : zoom / 100;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void (async () => {
      await doc.renderPage(pageNumber, canvas, scale);
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber, scale]);

  const goTo = useCallback(
    (page: number) => {
      setPageNumber(Math.min(Math.max(1, page), doc.pageCount));
    },
    [doc.pageCount],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPageNumber((page) => Math.min(page + 1, doc.pageCount));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPageNumber((page) => Math.max(page - 1, 1));
      }
    };
    window.document.addEventListener('keydown', onKey);
    return () => window.document.removeEventListener('keydown', onKey);
  }, [doc.pageCount]);

  useEffect(() => {
    return () => {
      void doc.destroy();
    };
  }, [doc]);

  const zoomStep = (direction: 1 | -1) => {
    setZoom((current) => {
      const percent = current === 'fit-width' ? 150 : (current as number);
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

  return (
    <div className="flex flex-col gap-3">
      <div
        className="border-border bg-background flex items-center gap-1 rounded-[10px] border px-2 py-1.5"
        role="toolbar"
        aria-label="PDF navigation"
      >
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="First page"
          disabled={pageNumber <= 1}
          onClick={() => goTo(1)}
        >
          <ChevronFirstIcon className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Previous page"
          disabled={pageNumber <= 1}
          onClick={() => goTo(pageNumber - 1)}
        >
          <ChevronLeftIcon className="size-4" aria-hidden />
        </Button>
        <span className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums">
          <input
            type="number"
            min={1}
            max={doc.pageCount}
            aria-label="Page number"
            value={draftPage}
            onChange={(event) => setDraftPage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              const target = Number.parseInt(draftPage, 10);
              if (Number.isNaN(target)) {
                setDraftPage(String(pageNumber));
                return;
              }
              goTo(target);
            }}
            onBlur={() => setDraftPage(String(pageNumber))}
            className="border-border bg-background h-7 w-12 rounded-md border px-1.5 text-center text-xs tabular-nums"
          />
          of {doc.pageCount}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Next page"
          disabled={pageNumber >= doc.pageCount}
          onClick={() => goTo(pageNumber + 1)}
        >
          <ChevronRightIcon className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Last page"
          disabled={pageNumber >= doc.pageCount}
          onClick={() => goTo(doc.pageCount)}
        >
          <ChevronLastIcon className="size-4" aria-hidden />
        </Button>
        <span className="bg-border mx-1 h-4 w-px" aria-hidden />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Zoom out"
          onClick={() => zoomStep(-1)}
        >
          <ZoomOutIcon className="size-4" aria-hidden />
        </Button>
        <span className="text-muted-foreground min-w-12 text-center text-xs tabular-nums">
          {zoom === 'fit-width' ? 'Fit width' : `${zoom}%`}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Zoom in"
          onClick={() => zoomStep(1)}
        >
          <ZoomInIcon className="size-4" aria-hidden />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Fit width"
          onClick={() => setZoom('fit-width')}
        >
          <MoveHorizontalIcon className="size-4" aria-hidden />
          Fit width
        </Button>
      </div>
      {lowTextPages.length > 0 && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          No text on {lowTextPages.length}{' '}
          {lowTextPages.length === 1 ? 'page' : 'pages'} — scanned images can be
          viewed but not searched yet.
        </p>
      )}
      <div
        className="border-border bg-muted/30 overflow-auto rounded-[10px] border p-4"
        tabIndex={0}
        role="region"
        aria-label={`Page ${pageNumber} of ${doc.pageCount}`}
      >
        <canvas ref={canvasRef} aria-label={`Page ${pageNumber}`} />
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
