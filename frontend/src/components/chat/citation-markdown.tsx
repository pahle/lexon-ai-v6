'use client';

import { createPortal } from 'react-dom';
import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  createContext,
  useContext,
  Fragment,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  FileTextIcon,
  ScanSearchIcon,
} from 'lucide-react';
import type { ChatCitationData } from '@lexon/contracts';
import { cn } from '@/lib/utils';

const MARKER_START = '\uE000';
const MARKER_END = '\uE001';
const MARKER_RE = /\uE000(\d+)\uE001/g;
const TRAILING_PUNCTUATION = /^([.,;:!?]+)/;

export interface CitationMarkdownProps {
  readonly source: string;
  readonly citations: readonly ChatCitationData[];
}

export function sortedCitations(citations: readonly ChatCitationData[]) {
  return citations
    .map((citation, index) => ({ citation, index }))
    .sort(
      (a, b) => a.citation.position - b.citation.position || a.index - b.index,
    );
}

/** Inserts private-use markers at positions in the stripped markdown source. */
export function sourceWithCitationMarkers(
  source: string,
  citations: readonly ChatCitationData[],
): string {
  let next = source;
  const ordered = sortedCitations(citations);
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const item = ordered[index]!;
    if (item.citation.position < 0 || item.citation.position > next.length)
      continue;
    const marker = `${MARKER_START}${index}${MARKER_END}`;
    next =
      next.slice(0, item.citation.position) +
      marker +
      next.slice(item.citation.position);
  }
  return next;
}

export type OrderedCitation = ReturnType<typeof sortedCitations>[number];
export const CitationInjectionContext = createContext<
  readonly OrderedCitation[]
>([]);

/**
 * Pinned popovers keyed by citation id, held above the message content tree.
 * The terminal canonical reconcile rebuilds assistant message parts in
 * canonical order — the streamed index-keyed text part shifts key and React
 * remounts the markdown subtree. Component-local pin state dies in that
 * remount, so a popover the user opened while the run finished vanished about
 * a second later (F8 browser-e2e CI flake, run 48377145090). The pin is user
 * intent, not transient pointer state: it belongs outside the rebuild. The
 * thread wires this provider around its messages; without one the pill falls
 * back to local state, which keeps non-thread usages (and unit tests of the
 * pre-fix shape) working unchanged.
 */
export const CitationPinContext = createContext<{
  readonly pinned: ReadonlySet<string>;
  readonly pin: (citationId: string) => void;
  readonly unpin: (citationId: string) => void;
} | null>(null);

export function CitationPinProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  const pin = useCallback((citationId: string) => {
    setPinned((current) =>
      current.has(citationId) ? current : new Set(current).add(citationId),
    );
  }, []);
  const unpin = useCallback((citationId: string) => {
    setPinned((current) => {
      if (!current.has(citationId)) return current;
      const next = new Set(current);
      next.delete(citationId);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ pinned, pin, unpin }), [pinned, pin, unpin]);
  return (
    <CitationPinContext.Provider value={value}>
      {children}
    </CitationPinContext.Provider>
  );
}

/** Transforms rendered markdown children, replacing private-use citation
 * markers with interactive pills. Components in markdown-text.tsx call this
 * through the context so citation state can stream in without replacing the
 * memoized markdown component identities. */
export function useCitationInjectedChildren(children: ReactNode): ReactNode {
  const ordered = useContext(CitationInjectionContext);
  return injectCitations(children, [...ordered]);
}

function citationReference(citation: ChatCitationData): string {
  const anchor = citation.anchor ?? {};
  const page = typeof anchor.pageStart === 'number' ? anchor.pageStart : null;
  const paragraph =
    typeof anchor.paragraphStart === 'number' ? anchor.paragraphStart : null;
  const pieces: string[] = [];
  if (page !== null) pieces.push(`Page ${page}`);
  if (paragraph !== null) pieces.push(`paragraph ${paragraph}`);
  return pieces.length > 0 ? pieces.join(' · ') : 'Source passage';
}

function citationHref(citation: ChatCitationData): string | null {
  const document = citation.document;
  if (!document?.projectId) return null;
  const page =
    citation.anchor && typeof citation.anchor.pageStart === 'number'
      ? citation.anchor.pageStart
      : 1;
  const params = new URLSearchParams({ page: String(page) });
  params.set(
    'anchor',
    JSON.stringify({ page, bbox: citation.anchor?.bbox ?? null }),
  );
  return `/matters/${document.projectId}/documents/${document.documentId}?${params.toString()}`;
}

const POPOVER_WIDTH = 320;
const POPOVER_HORIZONTAL_GUTTER = 16;
const POPOVER_VERTICAL_GUTTER = 8;
const POPOVER_ANCHOR_GAP = 6;
const POPOVER_FALLBACK_HEIGHT = 180;
// Mobile shell chrome is h-14 (56px); the extra gutter keeps the popover
// shadow visibly clear of the header and its floating action pill.
const MOBILE_HEADER_CLEARANCE = 56 + POPOVER_VERTICAL_GUTTER;

/** floating-ui-style placement for the custom citation popover: centered on
 * the pill and horizontally clamped, below by default, flipped only on
 * vertical collision, and height-constrained so mobile chrome stays clear. */
export function citationPopoverPlacement({
  anchor,
  popoverHeight,
  viewportWidth,
  viewportHeight,
  mobile,
}: {
  readonly anchor: {
    readonly left: number;
    readonly width: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly popoverHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly mobile: boolean;
}) {
  const width = Math.min(
    POPOVER_WIDTH,
    viewportWidth - POPOVER_HORIZONTAL_GUTTER * 2,
  );
  const left = Math.max(
    POPOVER_HORIZONTAL_GUTTER,
    Math.min(
      anchor.left + anchor.width / 2 - width / 2,
      viewportWidth - width - POPOVER_HORIZONTAL_GUTTER,
    ),
  );
  const minTop = mobile ? MOBILE_HEADER_CLEARANCE : POPOVER_VERTICAL_GUTTER;
  const bottom = viewportHeight - POPOVER_VERTICAL_GUTTER;
  const belowTop = anchor.bottom + POPOVER_ANCHOR_GAP;
  const aboveBottom = anchor.top - POPOVER_ANCHOR_GAP;
  const belowSpace = bottom - belowTop;
  const aboveSpace = aboveBottom - minTop;
  const useAbove =
    popoverHeight > belowSpace &&
    (popoverHeight <= aboveSpace || aboveSpace > belowSpace);
  const viewportSpace = Math.max(0, bottom - minTop);
  const maxHeight = Math.max(
    0,
    Math.min(useAbove ? aboveSpace : belowSpace, viewportSpace),
  );
  const height = Math.min(popoverHeight, maxHeight);
  const desiredTop = useAbove ? aboveBottom - height : belowTop;
  const top = Math.max(minTop, Math.min(desiredTop, bottom - height));
  return { left, top, maxHeight };
}

/** The natural outer height of the popover even while max-height constrains
 * its rendered box: content overflow plus the border/chrome height. */
export function citationPopoverNaturalHeight({
  offsetHeight,
  clientHeight,
  scrollHeight,
}: {
  readonly offsetHeight: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}) {
  const chromeHeight = offsetHeight - clientHeight;
  return (
    Math.max(offsetHeight, scrollHeight + chromeHeight) ||
    POPOVER_FALLBACK_HEIGHT
  );
}

function CitationPill({
  citation,
  number,
  tail,
}: {
  readonly citation: ChatCitationData;
  readonly number: number;
  readonly tail: string;
}) {
  // Hover/focus open the popover transiently; clicking pins it. The pin is
  // user intent: it is kept in the thread-level pin store when one is wired
  // so it survives the terminal reconcile's markdown remount (see
  // CitationPinContext). Without a store the pill degrades to local pin
  // state — correct for a stable tree, still lost across a remount.
  const pinStore = useContext(CitationPinContext);
  const [transientOpen, setTransientOpen] = useState(false);
  const [localPinned, setLocalPinned] = useState(false);
  const pinned = pinStore
    ? pinStore.pinned.has(citation.citationId)
    : localPinned;
  const open = transientOpen || pinned;
  const [placement, setPlacement] = useState<{
    left: number;
    top: number;
    maxHeight: number;
  } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = `citation-popover-${citation.citationId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const verified = citation.status === 'verified';
  const title = citation.document?.title ?? 'Document';
  const href = citationHref(citation);

  // The store's pin/unpin identities are stable across renders even as the
  // pinned set changes, so these callbacks stay stable too and the outside
  // press listener is not re-registered on every streaming render.
  const storePin = pinStore?.pin;
  const storeUnpin = pinStore?.unpin;
  const citationId = citation.citationId;
  const pin = useCallback(() => {
    if (storePin) storePin(citationId);
    else setLocalPinned(true);
  }, [storePin, citationId]);
  const close = useCallback(() => {
    if (storeUnpin) storeUnpin(citationId);
    else setLocalPinned(false);
    setTransientOpen(false);
  }, [storeUnpin, citationId]);

  useEffect(() => {
    if (!open || !pinned) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (wrapRef.current?.contains(target) ||
          popoverRef.current?.contains(target))
      )
        return;
      close();
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    return () =>
      document.removeEventListener('pointerdown', closeOnOutsidePress);
  }, [open, pinned, close]);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    const update = () => {
      const anchor = wrapRef.current?.getBoundingClientRect();
      const popover = popoverRef.current;
      if (!anchor || !popover) return;
      const mobile = window.matchMedia?.('(max-width: 767px)').matches ?? false;
      const next = citationPopoverPlacement({
        anchor,
        popoverHeight: citationPopoverNaturalHeight(popover),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        mobile,
      });
      setPlacement((current) =>
        current?.left === next.left &&
        current?.top === next.top &&
        current?.maxHeight === next.maxHeight
          ? current
          : next,
      );
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex h-5 translate-y-[-1px] items-center whitespace-nowrap"
      data-citation-index={number}
      onMouseEnter={() => setTransientOpen(true)}
      onMouseLeave={() => setTransientOpen(false)}
      onFocus={(event) => {
        if (wrapRef.current?.contains(event.target)) setTransientOpen(true);
      }}
      onBlur={(event) => {
        if (!wrapRef.current?.contains(event.relatedTarget as Node | null))
          setTransientOpen(false);
      }}
      onKeyDown={closeOnEscape}
    >
      <button
        type="button"
        data-citation-pill
        {...(!verified ? { 'data-citation-unverified': true } : {})}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Citation ${number}: ${title}, ${verified ? 'verified' : 'unverified'}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          // Hover and focus open the popover before the click event arrives;
          // toggling here would immediately close it for every real pointer or
          // keyboard activation. Click pins it so the pointer can travel into
          // the portal and use the document link; outside press or Escape closes.
          pin();
          setTransientOpen(true);
        }}
        className={cn(
          'mx-px inline-flex h-5 items-center rounded-full bg-(--lexon-tint) px-1.5 align-middle text-xs font-medium text-foreground transition-shadow hover:shadow-[inset_0_0_0_1px_rgba(179,32,42,.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          !verified &&
            'gap-0.5 text-(--lexon-red-text) shadow-[inset_0_0_0_1px_rgba(179,32,42,.35)]',
        )}
      >
        {!verified ? (
          <CircleAlertIcon aria-hidden="true" className="size-[11px]" />
        ) : null}
        {number}
      </button>
      {tail}
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              id={popoverId}
              role="dialog"
              aria-label="Citation details"
              data-citation-popover
              className="bg-popover text-popover-foreground border-border fixed z-50 flex w-80 max-w-[calc(100vw-32px)] flex-col gap-2.5 overflow-y-auto rounded-xl border px-3.5 py-3 text-left text-sm whitespace-normal shadow-[0_16px_42px_-18px_rgba(8,6,6,.32),0_3px_10px_-3px_rgba(8,6,6,.12)]"
              style={{
                left: placement?.left ?? 16,
                top: placement?.top ?? 8,
                maxHeight: placement?.maxHeight,
                visibility: placement ? 'visible' : 'hidden',
              }}
            >
              {href ? (
                <a
                  href={href}
                  className="cp-title text-foreground hover:text-foreground -mx-1 flex items-center gap-2 rounded-md px-1 py-0.5 text-[13px] font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  aria-label={`Open ${title} at this citation`}
                >
                  <FileTextIcon
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                  <ArrowUpRightIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                  />
                </a>
              ) : (
                <div className="cp-title flex items-center gap-2 px-1 py-0.5 text-[13px] font-medium">
                  <FileTextIcon
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                </div>
              )}
              <p className="text-muted-foreground text-[13px] leading-4">
                {citationReference(citation)}
              </p>
              <blockquote className="border-border bg-muted/45 rounded-r-md border-l-2 px-2.5 py-1.5 font-serif text-[14px] leading-[1.55] italic">
                “{citation.quote}”
              </blockquote>
              {verified ? (
                <p
                  data-citation-verified
                  className="flex items-center gap-1.5 text-[13px] text-(--lexon-success)"
                >
                  <CircleCheckIcon aria-hidden="true" className="size-3.5" />
                  Verified — matches the document text
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-(--lexon-red-text)">
                    <CircleAlertIcon aria-hidden="true" className="size-3.5" />
                    Unverified
                  </p>
                  <p
                    data-citation-unverified-note
                    className="text-[12px] leading-4 text-(--lexon-red-text)"
                  >
                    This passage was not found in the document text — check the
                    source before relying on it.
                  </p>
                </div>
              )}
              {citation.ocrLowConfidence ? (
                <p
                  data-citation-ocr-warning
                  className="flex items-start gap-1.5 text-[12px] leading-4 text-(--lexon-warning)"
                >
                  <ScanSearchIcon
                    aria-hidden="true"
                    className="mt-px size-3.5 shrink-0"
                  />
                  This page has low-confidence OCR; compare the scan before
                  relying on exact wording.
                </p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

export function injectCitations(
  node: ReactNode,
  ordered: ReturnType<typeof sortedCitations>,
): ReactNode {
  if (typeof node === 'string') {
    const pieces: ReactNode[] = [];
    let last = 0;
    let key = 0;
    for (const match of node.matchAll(MARKER_RE)) {
      const at = match.index;
      if (at > last) pieces.push(node.slice(last, at));
      const ordinal = Number(match[1]);
      const item = ordered[ordinal];
      if (item) {
        const remainder = node.slice(at + match[0].length);
        const tailMatch = TRAILING_PUNCTUATION.exec(remainder);
        const tail = tailMatch?.[1] ?? '';
        const sequence = /:(\d+)$/.exec(item.citation.citationId)?.[1];
        pieces.push(
          <CitationPill
            key={`citation-${key++}`}
            citation={item.citation}
            number={sequence ? Number(sequence) : ordinal + 1}
            tail={tail}
          />,
        );
        last = at + match[0].length + tail.length;
      } else {
        last = at + match[0].length;
      }
    }
    if (last < node.length) pieces.push(node.slice(last));
    return pieces.length === 1 ? pieces[0] : pieces;
  }
  if (Array.isArray(node))
    return node.map((child, index) => (
      <Fragment key={index}>{injectCitations(child, ordered)}</Fragment>
    ));
  if (isValidElement(node)) {
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (element.props.children === undefined) return node;
    return cloneElement(element, {
      children: injectCitations(element.props.children, ordered),
    });
  }
  return node;
}

/** Block markdown elements get a recursive text transform; this preserves the
 * markdown parser's structure while inserting interactive inline pills. */
function cited<T extends { children?: ReactNode }>(
  Tag: keyof React.JSX.IntrinsicElements,
  ordered: ReturnType<typeof sortedCitations>,
  className?: string,
) {
  return function CitedNode(props: T) {
    const children = injectCitations(props.children, ordered);
    const Element = Tag as 'span';
    return <Element className={className}>{children}</Element>;
  };
}

export function CitationMarkdown({ source, citations }: CitationMarkdownProps) {
  const ordered = sortedCitations(citations);
  const marked = sourceWithCitationMarkers(source, citations);
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        p: cited('p', ordered, 'mb-2'),
        li: cited('li', ordered),
        h1: cited('h1', ordered),
        h2: cited('h2', ordered),
        h3: cited('h3', ordered),
        strong: cited('strong', ordered),
        blockquote: cited('blockquote', ordered),
      }}
    >
      {marked}
    </ReactMarkdown>
  );
}
