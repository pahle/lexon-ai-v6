// F7.1 task 13 step 5 — accessibility of the new enrichment surfaces in
// both themes: the OCR/preview list rows, the viewer notices, and the
// preview panels. Real contrast is checked in the capture harness; jsdom
// axe runs the structural ruleset with color-contrast disabled, matching
// the established pattern.
import { expect, it, vi, afterEach } from 'vitest';
import axe from 'axe-core';
import {
  PdfViewer,
  type PdfDocumentHandle,
} from '../src/components/matters/documents/pdf-viewer';
import { PreviewUnavailable } from '../src/components/matters/documents/docx-pending';
import { render, settle } from './render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function fakeHandle(pageCount: number): PdfDocumentHandle {
  return {
    pageCount,
    renderPage: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
});

async function axeScan(element: HTMLElement) {
  const results = await axe.run(element, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations;
}

for (const dark of [false, true]) {
  const theme = dark ? 'dark' : 'light';
  it(`viewer notices pass axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', dark);
    const view = await render(
      <PdfViewer
        document={fakeHandle(20)}
        initialPage={4}
        isMobile={false}
        ocrNotice={[
          { kind: 'running', done: 7, total: 20 },
          { kind: 'lowconf', pages: [4, 7] },
          { kind: 'not-read', failedPages: 1, overLimitPages: 2 },
        ]}
        onRetryOcr={() => undefined}
        renditionNotice
      />,
    );
    await settle();
    const violations = await axeScan(view.container);
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
    await view.unmount();
  });

  it(`the preview-unavailable panel passes axe in ${theme}`, async () => {
    document.documentElement.classList.toggle('dark', dark);
    const view = await render(
      <PreviewUnavailable
        projectId="11111111-1111-4111-8111-111111111111"
        displayName="Akta.docx"
        downloadUrl="/api/x"
        onRetry={() => undefined}
      />,
    );
    await settle();
    const violations = await axeScan(view.container);
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
    await view.unmount();
  });
}
