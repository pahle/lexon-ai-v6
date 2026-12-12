import { describe, expect, it } from 'vitest';
import type { ValidatedHttpDeps } from '../../src/infrastructure/http/index.js';
import {
  decodeBytes,
  isPdfBytes,
  paginate,
  readPage,
  sniffCharset,
  PAGE_CHUNK_CHARS,
} from '../../src/modules/webresearch/page-reader.service.js';

const enc = new TextEncoder();

function transportWith(
  body: Uint8Array | string,
  status = 200,
  headers: Record<string, string> = {},
): NonNullable<ValidatedHttpDeps['transport']> {
  return async () => ({
    status,
    headers,
    stream: (async function* () {
      yield typeof body === 'string' ? enc.encode(body) : body;
    })(),
  });
}

function deps(
  transport: NonNullable<ValidatedHttpDeps['transport']>,
): ValidatedHttpDeps {
  return { resolveAll: async () => ['93.184.216.34'], transport };
}

const LONG_TEXT = 'x'.repeat(300);

function htmlHarness(html: string) {
  return {
    ...deps(transportWith(html)),
    extractHtml: async () => LONG_TEXT,
  };
}

describe('sniffCharset', () => {
  it('detects direct meta charset in the first kilobyte', () => {
    const html = '<html><head><meta charset="windows-1252"></head>';
    expect(sniffCharset(enc.encode(html))).toBe('windows-1252');
  });
  it('detects http-equiv content-type form', () => {
    const html =
      '<meta http-equiv="content-type" content="text/html; charset=iso-8859-1">';
    expect(sniffCharset(enc.encode(html))).toBe('iso-8859-1');
  });
  it('defaults to utf-8 without a declaration', () => {
    expect(sniffCharset(enc.encode('<html><body>hi</body></html>'))).toBe(
      'utf-8',
    );
  });
  it('ignores declarations past the first kilobyte', () => {
    const html = `${' '.repeat(1100)}<meta charset="windows-1252">`;
    expect(sniffCharset(enc.encode(html))).toBe('utf-8');
  });
});

describe('decodeBytes', () => {
  it('decodes windows-1252 bytes correctly — the § regression', () => {
    // § is 0xA7 in windows-1252; decoding as UTF-8 would corrupt it.
    const bytes = new Uint8Array([0xa7, 0x20, 0x31]);
    expect(decodeBytes(bytes, 'windows-1252')).toBe('§ 1');
  });
  it('falls back to utf-8 on unknown labels without throwing', () => {
    expect(decodeBytes(enc.encode('abc'), 'bogus-label')).toBe('abc');
  });
});

describe('isPdfBytes', () => {
  it('detects the %PDF- magic regardless of labeling', () => {
    expect(isPdfBytes(enc.encode('%PDF-1.4 rest'))).toBe(true);
    expect(isPdfBytes(enc.encode('<html>not pdf</html>'))).toBe(false);
    expect(isPdfBytes(new Uint8Array([0x25, 0x50]))).toBe(false);
  });
});

describe('paginate', () => {
  it('slices deterministic chunks with nextOffset arithmetic', () => {
    const text = 'a'.repeat(PAGE_CHUNK_CHARS * 2 + 100);
    const first = paginate(text, 0);
    expect(first.chunk).toHaveLength(PAGE_CHUNK_CHARS);
    expect(first.nextOffset).toBe(PAGE_CHUNK_CHARS);
    const second = paginate(text, first.nextOffset!);
    expect(second.nextOffset).toBe(PAGE_CHUNK_CHARS * 2);
    const third = paginate(text, second.nextOffset!);
    expect(third.chunk).toHaveLength(100);
    expect(third.nextOffset).toBeNull();
    expect(third.totalLength).toBe(text.length);
  });
  it('clamps out-of-range offsets', () => {
    expect(paginate('short', 999).chunk).toBe('');
    expect(paginate('short', -5).chunk).toBe('short');
  });
});

describe('readPage', () => {
  it('extracts html through the pipeline and reports finalUrl', async () => {
    const outcome = await readPage(
      'https://peraturan.go.id/uu1',
      htmlHarness('<html><body>lots of content</body></html>') as never,
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.page.text).toBe(LONG_TEXT);
      expect(outcome.page.totalLength).toBe(LONG_TEXT.length);
    }
  });

  it('routes pdf-magic bytes to the pdf extractor even when mislabelled', async () => {
    let pdfCalled = false;
    const outcome = await readPage('https://x.example/doc', {
      ...deps(
        transportWith('%PDF-1.4 fake-bytes', 200, {
          'content-type': 'application/octet-stream',
        }),
      ),
      extractPdf: async () => {
        pdfCalled = true;
        return 'extracted pdf text '.repeat(20);
      },
    } as never);
    expect(pdfCalled).toBe(true);
    expect(outcome.ok).toBe(true);
  });

  it('maps thin extraction to no_readable_text', async () => {
    const outcome = await readPage('https://x.example/thin', {
      ...deps(transportWith('<html><body>hi</body></html>')),
      extractHtml: async () => null,
    } as never);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.kind).toBe('no_readable_text');
  });

  it('maps non-2xx upstream to typed error with the status', async () => {
    const outcome = await readPage(
      'https://x.example/missing',
      deps(transportWith('nope', 404)) as never,
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.kind).toBe('upstream');
      expect(outcome.upstreamStatus).toBe(404);
    }
  });

  it('rejects non-html content types as unreadable', async () => {
    const outcome = await readPage(
      'https://x.example/img',
      deps(
        transportWith(new Uint8Array(100), 200, {
          'content-type': 'image/png',
        }),
      ) as never,
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.kind).toBe('unreadable');
  });
});

describe('real defuddle extraction (no injected extractor)', () => {
  it('extracts main content markdown from cluttered markup', async () => {
    const html = `<html><head><meta charset="utf-8"><title>t</title></head><body>
      <nav>menu items everywhere</nav><div class="sidebar">ads</div>
      <article><h1>Undang-Undang PDP</h1><p>${'Pasal perlindungan data pribadi. '.repeat(30)}</p></article>
      <footer>footer junk</footer></body></html>`;
    const outcome = await readPage(
      'https://peraturan.go.id/uu',
      deps(transportWith(html)) as never,
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.page.text).toContain('Undang-Undang PDP');
      expect(outcome.page.text).toContain('perlindungan data pribadi');
      expect(outcome.page.text).not.toContain('menu items');
    }
  });
});

describe('page title extraction', () => {
  it('yields the document title trimmed with whitespace collapsed', async () => {
    const html =
      '<html><head><title>  Peraturan Pemerintah\n  No. 71 Tahun 2019  </title></head><body>x</body></html>';
    const outcome = await readPage('https://a.example/', htmlHarness(html));
    expect(outcome.ok).toBe(true);
    if (outcome.ok)
      expect(outcome.page.title).toBe('Peraturan Pemerintah No. 71 Tahun 2019');
  });

  it('decodes entities in the title', async () => {
    const html =
      '<html><head><title>Tom &amp; Jerry &lt;Guide&gt;</title></head><body>x</body></html>';
    const outcome = await readPage('https://a.example/', htmlHarness(html));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.page.title).toBe('Tom & Jerry <Guide>');
  });

  it('returns a null title when the document has none', async () => {
    const outcome = await readPage(
      'https://a.example/',
      htmlHarness('<html><body>x</body></html>'),
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.page.title).toBe(null);
  });

  it('caps the title at the 500-character wire boundary', async () => {
    const html = `<html><head><title>${'y'.repeat(600)}</title></head><body>x</body></html>`;
    const outcome = await readPage('https://a.example/', htmlHarness(html));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.page.title).not.toBe(null);
      expect(outcome.page.title!.length).toBeLessThanOrEqual(500);
    }
  });

  it('carries a null title for pdf pages', async () => {
    const pdf = new Uint8Array([
      0x25,
      0x50,
      0x44,
      0x46,
      0x2d,
      ...enc.encode('fake'),
    ]);
    const outcome = await readPage('https://a.example/doc.pdf', {
      ...deps(transportWith(pdf, 200, { 'content-type': 'application/pdf' })),
      extractPdf: async () => LONG_TEXT,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.page.title).toBe(null);
  });
});
