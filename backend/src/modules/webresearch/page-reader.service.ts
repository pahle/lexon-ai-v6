// The page reader pipeline (F11 spec S12): fetch through the validated client,
// charset sniff + native TextDecoder decode (mandatory — Indonesian legal
// legacy sites serve windows-1252/ISO-8859-1 that corrupts § under UTF-8),
// PDF detection by magic bytes, defuddle+linkedom main-content extraction to
// markdown, bounded pagination. Typed errors only, zero logging.

import { parseHTML } from 'linkedom';
import { Defuddle } from 'defuddle/node';
import {
  validatedFetch,
  type ValidatedHttpDeps,
} from '../../infrastructure/http/index.js';
import { extractPdfContent } from '../documents/index.js';

export const PAGE_CHUNK_CHARS = 20_000;
export const MIN_READABLE_CHARS = 200;
const HTML_CAP_BYTES = 2 * 1024 * 1024;
const PDF_CAP_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const SNIFF_BYTES = 1024;

export type PageReadErrorKind =
  | 'blocked'
  | 'too_large'
  | 'not_public'
  | 'no_readable_text'
  | 'unreadable'
  | 'upstream';

export interface PageContent {
  readonly text: string;
  readonly finalUrl: string;
  readonly totalLength: number;
  readonly title: string | null;
}

export type PageReadOutcome =
  | { readonly ok: true; readonly page: PageContent }
  | {
      readonly ok: false;
      readonly kind: PageReadErrorKind;
      readonly upstreamStatus?: number;
    };

const USER_AGENT = 'LexonResearch/1.0 (+https://lexon.id/bot)';

// HTML5-tradition charset sniffing over the first kilobyte only: a <meta>
// declaration beyond it is too late to matter and scanning more invites cost.
export function sniffCharset(headBytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(
    headBytes.slice(0, SNIFF_BYTES),
  );
  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  if (direct) return direct[1]!.toLowerCase();
  const httpequiv =
    /<meta[^>]+http-equiv\s*=\s*["']content-type["'][^>]*content\s*=\s*["'][^"']*charset=\s*([a-z0-9_-]+)/i.exec(
      head,
    );
  if (httpequiv) return httpequiv[1]!.toLowerCase();
  return 'utf-8';
}

export function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    // Unknown labels fall back to UTF-8 — never throw on legacy bytes.
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

export function isPdfBytes(headBytes: Uint8Array): boolean {
  return (
    headBytes.length >= 5 &&
    headBytes[0] === 0x25 && // %
    headBytes[1] === 0x50 && // P
    headBytes[2] === 0x44 && // D
    headBytes[3] === 0x46 && // F
    headBytes[4] === 0x2d // -
  );
}

// Document title for the read pill (owner-ruled wire extension). Parsed from
// the head region only — titles never live deeper — with entity decoding from
// the real parser, whitespace collapsed, capped at the 500-character wire
// boundary so a hostile or broken page cannot fail the activity schema.
const TITLE_SCAN_CHARS = 65_536;
const TITLE_WIRE_CAP = 500;

export function extractHtmlTitle(html: string): string | null {
  const { document } = parseHTML(html.slice(0, TITLE_SCAN_CHARS));
  const raw = document.querySelector('title')?.textContent;
  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized === '') return null;
  return normalized.slice(0, TITLE_WIRE_CAP);
}

async function extractHtmlText(
  html: string,
  url: string,
): Promise<string | null> {
  const { document } = parseHTML(html);
  const result = await Defuddle(document, url, { markdown: true });
  const content = typeof result?.content === 'string' ? result.content : '';
  return content.trim().length >= MIN_READABLE_CHARS ? content : null;
}

async function extractPdfText(bytes: Uint8Array): Promise<string | null> {
  const extraction = await extractPdfContent(bytes, undefined, {
    copyData: true,
  });
  const text = extraction.pages
    .map((page) =>
      page.items
        .map((item: { str?: string }) =>
          typeof item?.str === 'string' ? item.str : '',
        )
        .join(' '),
    )
    .join('\n\n')
    .trim();
  return text.length >= MIN_READABLE_CHARS ? text : null;
}

export interface PageReaderDeps extends ValidatedHttpDeps {
  readonly extractHtml?: typeof extractHtmlText;
  readonly extractPdf?: typeof extractPdfText;
}

// Fetches and extracts a page's full main text. Pagination happens at the
// tool layer over this text — the reader returns the complete extraction
// because per-run caching (S6/S12) makes repeat reads free.
export async function readPage(
  url: string,
  deps: PageReaderDeps = {},
): Promise<PageReadOutcome> {
  const result = await validatedFetch(
    {
      url,
      method: 'GET',
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/pdf,*/*',
      },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBodyBytes: PDF_CAP_BYTES,
    },
    deps,
  );
  if (!result.ok) {
    if (result.error.kind === 'blocked_host')
      return { ok: false, kind: 'blocked' };
    if (result.error.kind === 'too_large')
      return { ok: false, kind: 'too_large' };
    if (result.error.kind === 'invalid_url')
      return { ok: false, kind: 'not_public' };
    return { ok: false, kind: 'upstream' };
  }
  const { status, body, headers, finalUrl } = result.response;
  if (status < 200 || status >= 300)
    return { ok: false, kind: 'upstream', upstreamStatus: status };

  const htmlish =
    isPdfBytes(body) === false && body.byteLength <= HTML_CAP_BYTES;
  try {
    if (isPdfBytes(body)) {
      const extract = deps.extractPdf ?? extractPdfText;
      const text = await extract(body);
      if (text === null) return { ok: false, kind: 'no_readable_text' };
      return {
        ok: true,
        page: { text, finalUrl, totalLength: text.length, title: null },
      };
    }
    if (!htmlish) return { ok: false, kind: 'too_large' };
    const contentType =
      typeof headers['content-type'] === 'string'
        ? headers['content-type']
        : '';
    if (
      contentType !== '' &&
      !/text\/html|application\/xhtml|text\/plain/i.test(contentType)
    )
      return { ok: false, kind: 'unreadable' };
    const charset = sniffCharset(body);
    const html = decodeBytes(body, charset);
    const extract = deps.extractHtml ?? extractHtmlText;
    const text = await extract(html, finalUrl);
    if (text === null) return { ok: false, kind: 'no_readable_text' };
    return {
      ok: true,
      page: {
        text,
        finalUrl,
        totalLength: text.length,
        title: extractHtmlTitle(html),
      },
    };
  } catch {
    return { ok: false, kind: 'unreadable' };
  }
}

// Character-offset pagination over an extracted text (S12): deterministic
// slices the model can walk with next_offset.
export function paginate(
  text: string,
  offset: number,
): { chunk: string; nextOffset: number | null; totalLength: number } {
  const safeOffset = Math.max(0, Math.min(offset, text.length));
  const chunk = text.slice(safeOffset, safeOffset + PAGE_CHUNK_CHARS);
  const end = safeOffset + chunk.length;
  return {
    chunk,
    nextOffset: end < text.length ? end : null,
    totalLength: text.length,
  };
}
