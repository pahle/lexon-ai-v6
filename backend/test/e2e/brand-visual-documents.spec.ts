// F7 task 15 + F7.1 task 16 — the document capture states in the F4.1
// visual index. Real auth/org/shell; deterministic document payloads by
// route interception — processing states are transient in a live pipeline,
// so captures must drive them by fixture exactly like the F6 matters set.
// The PDF viewer canvas is real: the content route fixture serves valid
// range-aware PDF bytes and pdfjs renders them.
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  captureBrandViews,
  captureSupplementaryShot,
} from './brand-visual-support.js';
import { applyTheme } from './visual-support.js';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import {
  adilWorld,
  andi,
  dewi,
  installAdilMemberCount,
  installMatterFixtures,
  matterList,
  signInAs,
  sinarId,
} from './matter-state-fixtures.js';
import { makeEditorPrototypeVisualDocx } from '../helpers/f14-docx-fixture.js';

const stack = () => descriptor();
const matterUrl = (id: string) => `${stack().frontendUrl}/matters/${id}`;

const DOC1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const DOC2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02';
const DOCX1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03';
const VER1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01';
const VER2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02';
// r20 repurposes the former low-text capture as the terminal not-read
// state; DOCLOW's detail payload carries the failed/over-limit OCR fields.
const DOCLOW = 'dddddddd-dddd-4ddd-8ddd-dddddddddd04';
// F7.1 task 16 / r20 ids: OCR running and low-confidence viewers, the
// single-image viewer, the ready DOCX rendition, and the preparing panel.
const DOCSCAN = 'dddddddd-dddd-4ddd-8ddd-dddddddddd05';
const DOCLOWCONF = 'dddddddd-dddd-4ddd-8ddd-dddddddddd06';
const DOCIMAGE = 'dddddddd-dddd-4ddd-8ddd-dddddddddd07';
const DOCDOCXREADY = 'dddddddd-dddd-4ddd-8ddd-dddddddddd08';
const DOCPREPARING = 'dddddddd-dddd-4ddd-8ddd-dddddddddd09';

/** Valid n-page PDF built from per-page text lines. The default — a full
 * first page and a nearly empty second — serves the plain viewer; the
 * low-text state extends it with a third nearly empty page so the advertised
 * lowTextPages [2, 3] are honest for the bytes the canvas renders. */
function capturePdf(
  pages: readonly string[] = [
    'Perjanjian ini mengikat para pihak sejak ditandatangani.',
    'x',
  ],
): Buffer {
  const n = pages.length;
  const fontId = 2 * n + 3;
  const streams = pages.map((line) => `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`);
  const kids = pages.map((_, i) => `${3 + i} 0 R`).join(' ');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Kids[${kids}]/Count ${n}>>`,
    ...pages.map(
      (_, i) =>
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 ${fontId} 0 R>>>>/Contents ${n + 3 + i} 0 R>>`,
    ),
    ...streams.map(
      (stream) => `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    ),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function versionRow(overrides: Record<string, unknown>) {
  return {
    id: VER1,
    versionNumber: 1,
    mediaType: 'application/pdf',
    sizeBytes: 184_320,
    status: 'ready',
    stage: null,
    reasonCode: null,
    pageCount: 12,
    lowTextPages: [],
    language: 'id',
    processingAttempts: 1,
    ocrState: 'not_needed',
    ocrPagesDone: null,
    ocrPagesTotal: null,
    ocrPageLimitTotal: null,
    ocrLowConfidencePages: [],
    ocrArtifactAvailable: false,
    previewState: 'not_needed',
    uploadedByUserId: dewi.userId,
    uploadedByName: dewi.name,
    createdAt: '2026-11-20T08:30:00.000Z',
    activatedAt: '2026-11-20T08:30:00.000Z',
    processedAt: '2026-11-20T08:31:00.000Z',
    ...overrides,
  };
}

function documentRow(overrides: Record<string, unknown>) {
  return {
    id: DOC1,
    projectId: sinarId,
    displayName: 'Perjanjian kerja sama.pdf',
    versionCount: 2,
    currentVersion: versionRow({ id: VER2, versionNumber: 2 }),
    uploadedByUserId: dewi.userId,
    uploadedByName: dewi.name,
    createdAt: '2026-11-20T08:30:00.000Z',
    updatedAt: '2026-11-20T08:30:00.000Z',
    ...overrides,
  };
}

/** Per-state document list payloads. Processing states cover the pipeline
 * surface: scanning/extracting spinners, failed with reason, blocked with
 * shield — the transient rows no live capture could freeze. */
function listPayload(state: string) {
  // r19's list rows surface the low-text indicator ('No text on 3 pages' on
  // the scan row) — one ready row carries it so the line is demonstrated in
  // the gating list captures and the supplementary mobile pairs. The detail
  // payload constructs its own rows independently, so the plain viewer is
  // unaffected; the banner itself is demonstrated by the divergent DOCLOW.
  const ready1 = documentRow({
    currentVersion: versionRow({
      id: VER2,
      versionNumber: 2,
      lowTextPages: [2, 3, 4],
    }),
  });
  const ready2 = documentRow({
    id: DOC2,
    displayName: 'Surat kuasa direksi.docx',
    currentVersion: versionRow({
      id: VER2,
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 96_102,
      pageCount: null,
    }),
    uploadedByUserId: andi.userId,
    uploadedByName: andi.name,
  });
  switch (state) {
    case 'empty':
      return [];
    case 'processing':
      // r20's changed processing composition: the widened pipeline now
      // demonstrates Converting for a legacy DOC alongside scanning,
      // extraction, and one already-ready row.
      return [
        documentRow({
          displayName: 'Surat pernyataan 2009.doc',
          currentVersion: versionRow({
            mediaType: 'application/msword',
            sizeBytes: 192_512,
            status: 'converting',
            stage: 'convert',
            pageCount: null,
          }),
        }),
        documentRow({
          id: DOC2,
          displayName: 'Perjanjian Jual Beli Tanah.docx',
          currentVersion: versionRow({
            mediaType:
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            sizeBytes: 319_488,
            status: 'scanning',
            stage: null,
            pageCount: null,
          }),
          uploadedByUserId: andi.userId,
          uploadedByName: andi.name,
        }),
        documentRow({
          id: DOCX1,
          displayName: 'Surat kuasa khusus.pdf',
          currentVersion: versionRow({
            sizeBytes: 655_360,
            status: 'extracting',
            stage: 'extract',
            pageCount: null,
          }),
          uploadedByUserId: andi.userId,
          uploadedByName: andi.name,
        }),
        documentRow({
          displayName: 'Perjanjian Jual Beli Tanah.pdf',
          currentVersion: versionRow({
            id: VER2,
            versionNumber: 2,
            sizeBytes: 4_400_000,
          }),
          uploadedByUserId: andi.userId,
          uploadedByName: andi.name,
        }),
      ];
    case 'ocr': {
      // r20's mixed enrichment list, with wire values exactly as the API
      // carries them. Names/media types/sizes mirror the prototype drawing;
      // the enrichment counters are what the status cells render.
      const enrichment = (
        id: string,
        displayName: string,
        mediaType: string,
        sizeBytes: number,
        uploadedBy: typeof dewi,
        versionOverrides: Record<string, unknown>,
      ) =>
        documentRow({
          id,
          displayName,
          currentVersion: versionRow({
            mediaType,
            sizeBytes,
            ...versionOverrides,
          }),
          uploadedByUserId: uploadedBy.userId,
          uploadedByName: uploadedBy.name,
        });
      return [
        enrichment(
          DOCSCAN,
          'Putusan PN Jkt 2019.pdf',
          'application/pdf',
          7_128_000,
          andi,
          {
            pageCount: 20,
            ocrState: 'running',
            ocrPagesDone: 7,
            ocrPagesTotal: 20,
          },
        ),
        enrichment(
          'dddddddd-dddd-4ddd-8ddd-dddddddddd0a',
          'Surat pernyataan 2011.doc',
          'application/msword',
          1_990_000,
          andi,
          {
            pageCount: 3,
            ocrState: 'waiting_capacity',
            ocrPagesTotal: 3,
          },
        ),
        enrichment(
          'dddddddd-dddd-4ddd-8ddd-dddddddddd0b',
          'Akta kompilasi 2009.tif',
          'image/tiff',
          50_400_000,
          andi,
          {
            pageCount: 640,
            ocrState: 'done_partial',
            ocrPagesDone: 500,
            ocrPagesTotal: 500,
            ocrPageLimitTotal: 140,
            ocrArtifactAvailable: true,
          },
        ),
        enrichment(
          'dddddddd-dddd-4ddd-8ddd-dddddddddd0c',
          'KTP Direksi scan.png',
          'image/png',
          2_510_000,
          andi,
          {
            pageCount: 1,
            ocrState: 'done',
            ocrPagesDone: 1,
            ocrPagesTotal: 1,
            ocrLowConfidencePages: [1],
            ocrArtifactAvailable: true,
          },
        ),
        enrichment(
          'dddddddd-dddd-4ddd-8ddd-dddddddddd0d',
          'Foto lokasi sengketa.jpg',
          'image/jpeg',
          3_250_000,
          andi,
          {
            pageCount: 1,
            ocrState: 'failed',
            ocrPagesDone: 0,
            ocrPagesTotal: 1,
          },
        ),
      ];
    }
    case 'ready':
      return [ready1, ready2];
    default:
      return [ready1, ready2];
  }
}

/** Intercepts the documents API surface with deterministic payloads plus a
 * range-capable content route serving real PDF bytes. Must be installed
 * AFTER the matter fixtures so it wins route order for document paths. */
async function installDocumentFixtures(
  page: Page,
  getState: () => string,
  getEditorState: () => string = () => 'readonly',
) {
  const pdf = capturePdf();
  const editorBytes = () =>
    Buffer.from(
      makeEditorPrototypeVisualDocx({
        redlines: ['suggesting', 'ai-edits'].includes(getEditorState()),
      }),
    );
  const lowTextPdf = capturePdf(
    Array.from(
      { length: 14 },
      (_, index) => `Halaman ${index + 1} perjanjian jual beli tanah.`,
    ),
  );
  // The wire page counts and the bytes must agree: pdfjs takes its toolbar
  // count from the served document, so the r20 captures serve honestly
  // paginated PDFs even though every page's text is fixture-simple.
  const manyPagePdf = (count: number) =>
    capturePdf(
      Array.from(
        { length: count },
        (_, index) => `Halaman ${index + 1} dokumen pemindaian.`,
      ),
    );
  const contentPdf = (path: string) => {
    if (path.includes(DOCLOW)) return lowTextPdf;
    if (path.includes(DOCSCAN)) return manyPagePdf(20);
    if (path.includes(DOCLOWCONF)) return manyPagePdf(12);
    if (path.includes(DOCDOCXREADY)) return manyPagePdf(6);
    if (path.includes(DOCIMAGE)) return manyPagePdf(1);
    return pdf;
  };
  // The task-11 documents card reads the folder-tree level rather than the
  // legacy flat list. Keep the same deterministic rows, but wrap them in the
  // folder-tree wire shape — including the nullable container/folder fields
  // the shared schema requires — so captures remain deterministic.
  await page.route(
    /\/api\/projects\/[0-9a-f-]{36}\/folders(\?.*)?$/,
    async (route: Route) => {
      const request = route.request();
      if (request.method() !== 'GET') return route.continue();
      const url = new URL(request.url());
      if (url.searchParams.has('folderId')) return route.continue();
      const items = listPayload(getState()).map((row) => ({
        ...row,
        folderId: null,
        libraryScope: null,
        libraryKind: null,
        libraryOwnerUserId: null,
      }));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          folder: null,
          breadcrumbs: [],
          folders: [],
          documents: { items, pageInfo: { nextCursor: null } },
        }),
      });
    },
  );

  await page.route(
    /\/api\/projects\/[0-9a-f-]{36}\/documents/,
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const json = (status: number, body: unknown, headers = {}) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(body),
          headers,
        });
      const path = url.pathname;
      // Content bytes — range-aware so pdfjs fetches exactly like the
      // production endpoint.
      if (method === 'GET' && /\/content$/.test(path)) {
        const editorDocument = path.includes(DOCDOCXREADY);
        const bytes = editorDocument ? editorBytes() : contentPdf(path);
        const contentType = editorDocument
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf';
        const range = /bytes=(\d+)-(\d*)/.exec(
          request.headers()['range'] ?? '',
        );
        if (range) {
          const start = Number(range[1]);
          const end = range[2] ? Number(range[2]) : bytes.length - 1;
          const slice = bytes.subarray(
            start,
            Math.min(end, bytes.length - 1) + 1,
          );
          return route.fulfill({
            status: 206,
            contentType,
            body: slice,
            headers: {
              'content-range': `bytes ${start}-${start + slice.length - 1}/${bytes.length}`,
              'accept-ranges': 'bytes',
              'content-disposition': 'attachment; filename="capture.pdf"',
              'x-content-type-options': 'nosniff',
              'cache-control': 'private, no-store',
            },
          });
        }
        return route.fulfill({
          status: 200,
          contentType,
          body: bytes,
          headers: {
            'accept-ranges': 'bytes',
            'content-disposition': 'attachment; filename="capture.pdf"',
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, no-store',
          },
        });
      }
      // F14 canonical editor fixture. The visual lane still owns only wire
      // determinism; the browser loads real DOCX bytes into the real EigenPal
      // surface, with lock/conflict/AI-edit states varied per capture.
      if (method === 'GET' && /\/editor$/.test(path)) {
        const locked = getEditorState() === 'locked-by-other';
        const now = '2026-11-20T08:35:00.000Z';
        return json(200, {
          documentId: DOCDOCXREADY,
          documentName: 'Perjanjian Jual Beli Tanah.docx',
          currentVersionId: VER2,
          currentVersionNumber: 2,
          mediaType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          access: getEditorState() === 'readonly' ? 'viewer' : 'owner',
          lock: locked
            ? {
                holderUserId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                acquiredAt: now,
                heartbeatAt: now,
                expiresAt: '2026-11-20T08:40:00.000Z',
              }
            : null,
          draft: null,
        });
      }
      if (method === 'GET' && /\/editor\/edits$/.test(path)) {
        const revisionAnchor = {
          v: 1,
          partName: '/word/document.xml',
          revisions: [
            {
              kind: 'insert',
              id: 'f14-capture-insert',
              author: 'Lexon AI (on behalf of Dewi Lestari)',
              date: '2026-11-20T08:34:00.000Z',
              startParagraphId: 'p-1',
              startOffset: 12,
              endParagraphId: 'p-1',
              endOffset: 34,
            },
          ],
        };
        return json(200, {
          edits:
            getEditorState() === 'ai-edits'
              ? [
                  {
                    editId: '99999999-9999-4999-8999-999999999991',
                    status: 'pending',
                    reasonSummary: 'Align the payment deadline.',
                    revisionAnchor,
                    decidedByUserId: null,
                    decidedAt: null,
                    createdAt: '2026-11-20T08:34:00.000Z',
                    sourceVersionId: VER1,
                    resultVersionId: VER2,
                    runId: '99999999-9999-4999-8999-999999999992',
                  },
                ]
              : [],
        });
      }
      if (method === 'POST' && /\/editor\/lock$/.test(path)) {
        const now = '2026-11-20T08:35:00.000Z';
        return json(201, {
          leaseToken: '88888888-8888-4888-8888-888888888888',
          holderUserId: dewi.userId,
          acquiredAt: now,
          heartbeatAt: now,
          expiresAt: '2026-11-20T08:40:00.000Z',
        });
      }
      if (
        method === 'POST' &&
        /\/editor\/lock\/(heartbeat|release)$/.test(path)
      ) {
        if (path.endsWith('/release')) return json(200, {});
        const now = '2026-11-20T08:35:00.000Z';
        return json(200, {
          leaseToken: '88888888-8888-4888-8888-888888888888',
          holderUserId: dewi.userId,
          acquiredAt: now,
          heartbeatAt: now,
          expiresAt: '2026-11-20T08:40:00.000Z',
        });
      }
      if (method === 'PUT' && /\/editor\/draft$/.test(path))
        return json(200, {});
      if (method === 'PUT' && /\/editor\/versions$/.test(path)) {
        if (getEditorState() === 'conflict')
          return json(409, { error: 'editor_stale' });
        return json(201, {
          versionId: VER2,
          sha256: '0'.repeat(64),
          sizeBytes: editorBytes().byteLength,
          createdAt: '2026-11-20T08:36:00.000Z',
        });
      }
      if (method === 'GET' && /\/editor\/export$/.test(path))
        return route.fulfill({
          status: 200,
          contentType: 'application/octet-stream',
          body: editorBytes(),
        });
      if (method === 'GET' && /\/versions$/.test(path)) {
        return json(200, {
          items: [versionRow({ versionNumber: 2, id: VER2 }), versionRow({})],
          pageInfo: { nextCursor: null },
        });
      }
      // Detail for a single document id.
      const detailMatch = /\/documents\/([0-9a-f-]{36})\/?$/.exec(path);
      if (method === 'GET' && detailMatch) {
        const id = detailMatch[1]!;
        if (id === DOCX1 || /docx/i.test(id))
          return json(
            200,
            documentRow({
              id: DOCX1,
              displayName: 'Surat kuasa direksi.docx',
              currentVersion: versionRow({
                mediaType:
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                pageCount: null,
                // F7.1 task 13 / r20: the capture's distinguishing state is
                // the failed rendition — the panel copy and the retry
                // surface are what the view adjudicates.
                previewState: 'unavailable',
              }),
            }),
          );
        // Unknown ids fall through to the real API, which answers the
        // honest 404 the not-found capture renders.
        if (id === DOCLOW)
          return json(
            200,
            documentRow({
              id: DOCLOW,
              displayName: 'Pemindai kontrak lama.pdf',
              currentVersion: versionRow({
                id: VER2,
                versionNumber: 2,
                pageCount: 14,
                ocrState: 'failed',
                ocrPagesDone: 0,
                ocrPagesTotal: 1,
                ocrPageLimitTotal: 2,
              }),
            }),
          );
        if (id === DOCSCAN)
          return json(
            200,
            documentRow({
              id: DOCSCAN,
              displayName: 'Putusan PN Jakarta 2019 — scan.pdf',
              currentVersion: versionRow({
                pageCount: 20,
                ocrState: 'running',
                ocrPagesDone: 7,
                ocrPagesTotal: 20,
              }),
            }),
          );
        if (id === DOCLOWCONF)
          return json(
            200,
            documentRow({
              id: DOCLOWCONF,
              displayName: 'Akta jual beli 2009.tif',
              currentVersion: versionRow({
                mediaType: 'image/tiff',
                pageCount: 12,
                ocrState: 'done',
                ocrPagesDone: 12,
                ocrPagesTotal: 12,
                ocrLowConfidencePages: [4, 7],
                ocrArtifactAvailable: true,
              }),
            }),
          );
        if (id === DOCIMAGE)
          return json(
            200,
            documentRow({
              id: DOCIMAGE,
              displayName: 'Foto lokasi sengketa.jpg',
              currentVersion: versionRow({
                mediaType: 'image/jpeg',
                pageCount: 1,
                ocrState: 'done',
                ocrPagesDone: 1,
                ocrPagesTotal: 1,
                ocrArtifactAvailable: true,
              }),
            }),
          );
        if (id === DOCDOCXREADY)
          return json(
            200,
            documentRow({
              id: DOCDOCXREADY,
              displayName: 'Perjanjian Jual Beli Tanah.docx',
              currentVersion: versionRow({
                id: VER2,
                versionNumber: 2,
                mediaType:
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                pageCount: 6,
                previewState: 'ready',
              }),
            }),
          );
        if (id === DOCPREPARING)
          return json(
            200,
            documentRow({
              id: DOCPREPARING,
              displayName: 'Rencana kerja sama.docx',
              currentVersion: versionRow({
                mediaType:
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                pageCount: null,
                previewState: 'preparing',
              }),
            }),
          );
        if (id === DOC1 || id === DOC2) return json(200, documentRow({ id }));
        return route.continue();
      }
      // List.
      if (method === 'GET') {
        const state = getState();
        return json(200, {
          items: listPayload(state),
          pageInfo: { nextCursor: null },
        });
      }
      return route.continue();
    },
  );

  // Upload sessions are client-shaped echoes: the client mints file ids and
  // the service answers the same ids with one-time presigned PUT URLs. The
  // capture fixtures echo deterministically — the matter exists only in
  // routes, so the real API could never open a session for it. The PUT
  // itself is what the progress capture stalls; the URL host is arbitrary.
  await page.route(
    /\/api\/projects\/[0-9a-f-]{36}\/upload-sessions$/,
    async (route: Route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON() as {
        files: Array<{
          fileId: string;
          name: string;
          mediaType: string;
          sizeBytes: number;
          sha256: string;
        }>;
      };
      const now = new Date().toISOString();
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccc01',
          projectId: sinarId,
          state: 'open',
          files: body.files.map((file) => ({
            id: file.fileId,
            name: file.name,
            mediaType: file.mediaType,
            sizeBytes: file.sizeBytes,
            sha256: file.sha256,
            state: 'pending',
            refusalReason: null,
            targetDocumentId: null,
            documentId: null,
            documentVersionId: null,
            uploadUrl: `${stack().frontendUrl}/capture-stall/${file.fileId}`,
          })),
          expiresAt: now,
          createdAt: now,
          updatedAt: now,
        }),
      });
    },
  );
}

test('F7 document capture states — card, upload, viewer', async ({
  page,
  playwright,
}) => {
  // Fourteen states x four variants, each with axe and real pdfjs renders.
  test.setTimeout(1_800_000);
  await adilWorld(page, playwright);
  const dewiId = await signInAs(page, dewi);
  await installAdilMemberCount(page);
  const env = { state: 'ready', editorState: 'readonly' };
  await installMatterFixtures(page, () => 'matters-list', {
    userIds: () => ({ [dewi.userId]: dewiId }),
    items: () =>
      matterList(env.state === 'matter-documents-viewer' ? 'viewer' : 'owner'),
  });
  await installDocumentFixtures(
    page,
    () => env.state,
    () => env.editorState,
  );
  await gotoWorkspace(page, 'Dewi');

  const openMatter = async () => {
    const response = await page.goto(matterUrl(sinarId));
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: 'Documents' }),
    ).toBeVisible();
  };

  await captureBrandViews(page, 'matter-documents-empty', {
    open: async () => {
      env.state = 'empty';
      await openMatter();
      await expect(page.getByText('No documents yet')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'matter-documents-processing', {
    open: async () => {
      env.state = 'processing';
      await openMatter();
      await expect(page.getByText('Surat pernyataan 2009.doc')).toBeVisible();
      await expect(page.getByText('Converting')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'matter-documents-ready', {
    open: async () => {
      env.state = 'ready';
      await openMatter();
      await expect(page.getByText('Perjanjian kerja sama.pdf')).toBeVisible();
    },
  });

  // r20's per-state scroll setup is part of the state definition: the
  // Documents card frames at the top, exactly as the prototype's own
  // matter-documents-ocr setup scrolls it into view.
  const scrollDocumentsCard = async () => {
    await page
      .getByRole('heading', { name: /^Documents(\s+\d+)?$/ })
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  };

  await captureBrandViews(page, 'matter-documents-ocr', {
    open: async () => {
      env.state = 'ocr';
      await openMatter();
      await expect(page.getByText('Putusan PN Jkt 2019.pdf')).toBeVisible();
      await expect(page.getByText('Reading scanned pages')).toBeVisible();
      await expect(page.getByText('7 of 20 pages')).toBeVisible();
      await expect(page.getByText('Waiting for OCR capacity')).toBeVisible();
      await expect(page.getByText('500 of 640 pages read')).toBeVisible();
      await expect(page.getByText('Low confidence: page 1')).toBeVisible();
      await expect(page.getByText('OCR failed')).toBeVisible();
      // Editor authority is visible in every form factor: r20's failed row
      // carries the inline Retry OCR action on desktop and mobile alike.
      await expect(
        page.getByRole('button', { name: 'Retry OCR' }),
      ).toBeVisible();
      await scrollDocumentsCard();
    },
  });

  await captureBrandViews(page, 'document-pdf-ocr-running', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCSCAN}`);
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-ocr-progress]')).toContainText(
        'Reading scanned pages — 7 of 20.',
      );
    },
  });

  await captureBrandViews(page, 'document-pdf-ocr-low-confidence', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCLOWCONF}`);
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-ocr-lowconf-notice]')).toContainText(
        'Text on pages 4 and 7 was read with low confidence',
      );
      // r20 frames page 4: the notice names it and the page itself carries
      // the citation-verification marker.
      await page.getByLabel('Page number').fill('4');
      await page.getByLabel('Page number').press('Enter');
      await expect(page.locator('[data-lowconf-page]')).toContainText(
        'Text on this page was read with low confidence',
      );
    },
  });

  await captureBrandViews(page, 'document-image-viewer', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCIMAGE}`);
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-image-page]')).toBeVisible();
      await expect(page.getByText('Single image')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'document-docx-preview', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCDOCXREADY}`);
      await expect(
        page.getByRole('button', { name: 'Viewing', exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole('textbox', { name: 'Document content' }),
      ).toBeAttached({ timeout: 30_000 });
    },
  });

  const openEditorCapture = async (
    state: string,
    prepare?: () => Promise<void>,
  ) => {
    env.state = 'ready';
    env.editorState = state;
    await page.goto(`${matterUrl(sinarId)}/documents/${DOCDOCXREADY}`);
    await expect(
      page.getByRole('button', { name: 'Viewing', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByRole('textbox', { name: 'Document content' }),
    ).toBeAttached({ timeout: 30_000 });
    await prepare?.();
  };

  await captureBrandViews(page, 'document-docx-editor-readonly', {
    visualSet: 'F14-visual',
    open: () => openEditorCapture('readonly'),
  });

  await captureBrandViews(page, 'document-docx-editor-editing', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('editing', async () => {
        await page
          .getByRole('button', { name: 'Editing', exact: true })
          .click();
        await expect(page.getByText('You hold the lock')).toBeVisible();
      }),
  });

  await captureBrandViews(page, 'document-docx-editor-suggesting', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('suggesting', async () => {
        await page
          .getByRole('button', { name: 'Suggesting', exact: true })
          .click();
        await expect(
          page.getByRole('button', { name: 'Suggesting', exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
      }),
  });

  await captureBrandViews(page, 'document-docx-editor-locked-by-other', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('locked-by-other', async () => {
        await expect(
          page.getByText('Locked by another editor.', { exact: true }),
        ).toBeVisible();
      }),
  });

  await captureBrandViews(page, 'document-docx-editor-conflict', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('conflict', async () => {
        await page
          .getByRole('button', { name: 'Editing', exact: true })
          .click();
        await expect(page.getByText('You hold the lock')).toBeVisible();
        await page.getByRole('button', { name: /save version/i }).click();
        await expect(
          page
            .getByRole('alert')
            .filter({ hasText: 'A newer version exists.' }),
        ).toBeVisible({ timeout: 15_000 });
      }),
  });

  await captureBrandViews(page, 'document-docx-editor-comments', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('comments', async () => {
        await page
          .getByRole('button', { name: 'Editing', exact: true })
          .click();
        const surface = page.getByRole('textbox', {
          name: 'Document content',
        });
        await surface.click();
        await surface.evaluate((element) => {
          const phrase = 'menjamin dengan itikad baik';
          const walker = element.ownerDocument.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT,
          );
          const nodes: Node[] = [];
          let node = walker.nextNode();
          while (node) {
            nodes.push(node);
            node = walker.nextNode();
          }
          const offsets: number[] = [];
          let text = '';
          for (const candidate of nodes) {
            offsets.push(text.length);
            text += candidate.textContent ?? '';
          }
          const at = text.indexOf(phrase);
          if (at < 0) throw new Error('comment target phrase not found');
          const locate = (offset: number) => {
            for (let index = nodes.length - 1; index >= 0; index -= 1) {
              const start = offsets[index]!;
              const current = nodes[index]!;
              const length = current.textContent?.length ?? 0;
              if (offset >= start && offset <= start + length)
                return { node: current, offset: offset - start };
            }
            throw new Error('comment target offset not found');
          };
          const start = locate(at);
          const end = locate(at + phrase.length);
          const range = element.ownerDocument.createRange();
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
          const selection = element.ownerDocument.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        });
        await page
          .getByRole('button', { name: 'Add comment', exact: true })
          .click();
        await page
          .getByRole('textbox', { name: 'New comment', exact: true })
          .fill('Mohon konfirmasi rumusan ini.');
        await page
          .getByRole('button', { name: 'Comment', exact: true })
          .click();
        await expect(
          page.getByText('Mohon konfirmasi rumusan ini.'),
        ).toBeVisible({ timeout: 15_000 });
        await page
          .getByRole('textbox', { name: 'Reply', exact: true })
          .fill('Sudah dicek terhadap term sheet.');
        await page.getByRole('button', { name: 'Reply', exact: true }).click();
        await expect(
          page.getByText('Sudah dicek terhadap term sheet.'),
        ).toBeVisible({ timeout: 15_000 });
      }),
  });

  await captureBrandViews(page, 'document-docx-editor-ai-edits', {
    visualSet: 'F14-visual',
    open: () =>
      openEditorCapture('ai-edits', async () => {
        await expect(page.locator('[data-document-edit-card]')).toBeVisible({
          timeout: 15_000,
        });
      }),
  });

  await captureBrandViews(page, 'document-versions-manage', {
    visualSet: 'F14-visual',
    open: async (viewport) => {
      env.state = 'ready';
      await page.goto(
        `${matterUrl(sinarId)}/documents/${DOCDOCXREADY}/versions`,
      );
      if (viewport === 'mobile') {
        await expect(
          page.locator('[data-slot="data-mobile-row"]', { hasText: 'v1' }),
        ).toBeVisible({ timeout: 15_000 });
      } else {
        await expect(
          page.getByRole('columnheader', { name: 'Version' }),
        ).toBeVisible({ timeout: 15_000 });
      }
      await page
        .getByRole('button', { name: 'Actions for version 1', exact: true })
        .click();
      await expect(
        page.getByRole('menuitem', { name: 'Restore', exact: true }),
      ).toBeVisible();
    },
    close: async () => {
      await page.keyboard.press('Escape');
    },
  });

  await captureBrandViews(page, 'document-preview-preparing', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCPREPARING}`);
      await expect(page.locator('[data-preview-preparing]')).toBeVisible();
      await expect(
        page.getByText(
          'Preparing the preview — the document is already ready',
          {
            exact: false,
          },
        ),
      ).toBeVisible();
      await expect(page.locator('canvas')).toHaveCount(0);
    },
  });

  // The upload button sits below the mobile fold — clicking it scrolls the
  // backing page down, while r19 frames the dialog over a top-scrolled
  // page. The dialog itself is fixed and unaffected; reset the backing
  // scroll for the honest element comparison.
  const resetBackingScroll = async () => {
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document
        .querySelectorAll('*')
        .forEach((el) => el.scrollTop > 0 && el.scrollTo(0, 0));
    });
  };

  await captureBrandViews(page, 'document-upload-empty', {
    open: async () => {
      // The prototype pins the empty dialog over the empty documents list
      // (matterDocsUpload('empty') = matterDocsPage('empty')).
      env.state = 'empty';
      await openMatter();
      await page.getByRole('button', { name: 'Upload' }).first().click();
      await expect(
        page.getByRole('dialog', { name: /upload documents/i }),
      ).toBeVisible();
      await resetBackingScroll();
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'document-pdf-viewer', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOC1}`);
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
    },
  });

  await captureBrandViews(page, 'document-pdf-low-text', {
    open: async () => {
      env.state = 'ready';
      // r20 repurposes this capture id as the terminal not-read state: one
      // OCR failure plus two over-limit pages compose the exact safety copy,
      // with the editor Retry OCR action in-frame.
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCLOW}`);
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('[data-ocr-notread]')).toContainText(
        "3 scanned pages couldn't be read: OCR failed on 1 page and 2 are over the 500-page OCR limit",
      );
      await expect(page.getByRole('button', { name: 'Retry OCR' })).toBeVisible(
        { timeout: 15_000 },
      );
    },
  });

  await captureBrandViews(page, 'document-docx-preview-unavailable', {
    open: async () => {
      env.state = 'ready';
      await page.goto(`${matterUrl(sinarId)}/documents/${DOCX1}`);
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(
        page.getByText('The preview could not be prepared', { exact: false }),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'document-versions', {
    open: async (viewport) => {
      env.state = 'ready';
      // r19's versions view is a standalone page — the product matches it
      // with a dedicated route reached from the document overflow menu.
      await page.goto(`${matterUrl(sinarId)}/documents/${DOC1}/versions`);
      // The data table renders list items below the mobile width breakpoint
      // — no columnheader elements exist there, exactly like the documents
      // card. Wait per viewport for the loaded rows.
      if (viewport === 'mobile') {
        await expect(
          page.locator('[data-slot="data-mobile-row"]', { hasText: 'v2' }),
        ).toBeVisible({ timeout: 15_000 });
      } else {
        await expect(
          page.getByRole('columnheader', { name: 'Version' }),
        ).toBeVisible({ timeout: 15_000 });
      }
    },
  });

  await captureBrandViews(page, 'document-not-found', {
    open: async () => {
      env.state = 'ready';
      await page.goto(
        `${matterUrl(sinarId)}/documents/00000000-0000-4000-8000-000000000999`,
      );
      // No fixture row matches — the route falls through to the real API,
      // which answers the honest 404 the page renders.
      await expect(page.getByText('Document not found')).toBeVisible({
        timeout: 15_000,
      });
    },
  });

  await captureBrandViews(page, 'document-delete', {
    open: async (viewport) => {
      env.state = 'ready';
      await openMatter();
      // The data table renders list items below the mobile width breakpoint
      // — no `tr` elements exist there. Bounded clicks: a regression here
      // must fail fast, never idle inside the capture test budget.
      const row =
        viewport === 'mobile'
          ? page.locator('[data-slot="data-mobile-row"]', {
              hasText: 'Perjanjian kerja sama.pdf',
            })
          : page.locator('tr', {
              hasText: 'Perjanjian kerja sama.pdf',
            });
      await row
        .getByRole('button', { name: /actions for/i })
        .click({ timeout: 15_000 });
      await page
        .getByRole('menuitem', { name: 'Delete' })
        .click({ timeout: 15_000 });
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await expect(page.getByRole('alertdialog')).toContainText(
        'Perjanjian kerja sama.pdf',
      );
      // r19 frames the dialog over a top-scrolled backing; opening it from
      // the mobile row menu scrolled the page down to reach the row.
      await resetBackingScroll();
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'document-legal-hold', {
    open: async () => {
      env.state = 'ready';
      await openMatter();
      const row = page.locator('tr, [data-slot="data-mobile-row"]', {
        hasText: 'Perjanjian kerja sama.pdf',
      });
      await row.getByRole('button', { name: /actions for/i }).click();
      await page.getByRole('menuitem', { name: 'Set legal hold' }).click();
      const dialog = page.getByRole('dialog', { name: 'Set legal hold' });
      await expect(dialog).toBeVisible();
      await dialog
        .getByLabel('Basis note (optional, visible in product)')
        .fill('Court preservation request');
    },
    close: async () => {
      await page.keyboard.press('Escape');
    },
    keepFocus: true,
  });

  await captureBrandViews(page, 'document-legal-hold-blocked', {
    open: async () => {
      env.state = 'ready';
      await page.route(
        (url) =>
          /\/api\/projects\/[0-9a-f-]+\/documents\/delete$/.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              succeeded: [],
              refused: [{ id: DOC1, reason: 'legal_hold' }],
            }),
          }),
      );
      await openMatter();
      const row = page.locator('tr, [data-slot="data-mobile-row"]', {
        hasText: 'Perjanjian kerja sama.pdf',
      });
      await row.getByRole('button', { name: /actions for/i }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Delete document' }).click();
      await expect(dialog).toContainText('Legal hold prevents deletion');
      await expect(dialog).toContainText(
        'A matter owner or organization owner/admin can lift the hold before deletion.',
      );
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await page.unroute((url) =>
        /\/api\/projects\/[0-9a-f-]+\/documents\/delete$/.test(url.pathname),
      );
    },
  });

  await captureBrandViews(page, 'matter-documents-viewer', {
    open: async () => {
      env.state = 'matter-documents-viewer';
      // The matter fixture rows carry myRole 'viewer' for this state — the
      // read-only surface: documents visible, no Upload, no row menus.
      await openMatter();
      await expect(page.getByText('Perjanjian kerja sama.pdf')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
      // Scope to the document row menus exactly — the chats list carries
      // its own actions-for buttons for every role.
      await expect(
        page.getByRole('button', {
          name: 'Actions for Perjanjian kerja sama.pdf',
        }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', {
          name: 'Actions for Surat kuasa direksi.docx',
        }),
      ).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'document-upload-duplicate', {
    open: async () => {
      env.state = 'ready';
      await openMatter();
      await page.getByRole('button', { name: 'Upload' }).first().click();
      await expect(
        page.getByRole('dialog', { name: /upload documents/i }),
      ).toBeVisible();
      await resetBackingScroll();
      // The list fixture already carries "Perjanjian kerja sama.pdf" — the
      // same name through the picker surfaces the duplicate choice. The
      // object form names the upload exactly: detection is filename equality.
      // r19 frames the duplicate dialog with TWO rows — the fixture uploads
      // the duplicate plus a second queued file so the capture matches the
      // reference composition (one choice row, one plain row).
      await page.getByLabel('Choose files to upload').setInputFiles([
        {
          name: 'Perjanjian kerja sama.pdf',
          mimeType: 'application/pdf',
          buffer: capturePdf(),
        },
        {
          name: 'Kwitansi pembayaran baru.pdf',
          mimeType: 'application/pdf',
          buffer: capturePdf(),
        },
      ]);
      await expect(
        page.getByText(/with this name exists/i).first(),
      ).toBeVisible({
        timeout: 15_000,
      });
      // Both rows must frame before the capture: exactly one duplicate
      // choice row and the plain queued row beneath it.
      await expect(page.getByRole('button', { name: 'Keep both' })).toHaveCount(
        1,
      );
      await expect(
        page.getByText('Kwitansi pembayaran baru.pdf'),
      ).toBeVisible();
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'document-upload-refusals', {
    open: async () => {
      env.state = 'ready';
      await openMatter();
      await page.getByRole('button', { name: 'Upload' }).first().click();
      await expect(
        page.getByRole('dialog', { name: /upload documents/i }),
      ).toBeVisible();
      await resetBackingScroll();
      // Refusals are terminal client-side rows — deterministic, no server
      // needed. The prototype pins two: over the 50 MB limit, wrong type.
      // Playwright rejects buffers over 50 MB — the oversized fixture goes
      // through the filesystem; the basenames carry the prototype's names.
      const { writeFile: writeFixture } = await import('node:fs/promises');
      const bigPath = '/tmp/Scan putusan pengadilan.pdf';
      const xlsmPath = '/tmp/template-simulasi.xlsm';
      await writeFixture(
        bigPath,
        Buffer.concat([
          Buffer.from('%PDF-1.4\n'),
          Buffer.alloc(51 * 1024 * 1024),
        ]),
      );
      await writeFixture(xlsmPath, Buffer.from('PK not a document'));
      // The prototype pins a third row that passes validation and sits
      // Queued behind the two refusals.
      const ktpPath = '/tmp/KTP Direksi — scan.pdf';
      await writeFixture(
        ktpPath,
        Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1100 * 1024)]),
      );
      await page
        .getByLabel('Choose files to upload')
        .setInputFiles([bigPath, xlsmPath, ktpPath]);
      await expect(page.getByText('Over the 50 MB file limit')).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.getByText(
          'Only PDF, DOCX, DOC, PNG, JPEG, and TIFF are supported',
        ),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Queued').first()).toBeVisible();
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  await captureBrandViews(page, 'document-upload-progress', {
    open: async () => {
      env.state = 'ready';
      await openMatter();
      await page.getByRole('button', { name: 'Upload' }).first().click();
      await expect(
        page.getByRole('dialog', { name: /upload documents/i }),
      ).toBeVisible();
      await resetBackingScroll();
      // Freeze mid-upload: the presigned PUT never resolves, so the
      // progress bar holds mid-flight — the only deterministic way to
      // capture a transient state. The session creation hits the real API
      // for honesty; only the object PUT is stalled.
      // The fixture echo points presigned URLs under /capture-stall/, so
      // the stall targets exactly them — a catch-all would swallow the
      // session creation POST itself (continue() bypasses the other
      // fixture routes; only fallback() chains).
      await page.route('**/capture-stall/*', () => {
        // never fulfill — the upload hangs in progress
      });
      // r19 pins three rows — two mid-flight and one queued. Uploads are
      // sequential by design (bounded memory), so the honest capture is one
      // bar in flight with the rest queued behind it.
      const { writeFile: writeFixture, mkdir } =
        await import('node:fs/promises');
      // Sizes pad to the r19-pinned values — the rows display the honest
      // file size, so the fixture files carry it. Files live in a clean
      // directory: the picker displays the basename, and a prefixed path
      // would leak the prefix into every row.
      const pad = (bytes: Buffer, size: number) => {
        const out = Buffer.alloc(size);
        bytes.copy(out);
        return out;
      };
      const rows: Array<[string, Buffer]> = [
        ['Perjanjian Jual Beli Tanah.pdf', pad(capturePdf(), 4_400_000)],
        ['Akta Pendirian PT Sinar Abadi.docx', pad(capturePdf(), 328_000)],
        ['Bukti transfer DP.pdf', pad(capturePdf(), 901_000)],
      ];
      const dir = '/tmp/lexon-capture-files';
      await mkdir(dir, { recursive: true });
      const paths: string[] = [];
      for (const [name, bytes] of rows) {
        const filePath = `${dir}/${name}`;
        await writeFixture(filePath, bytes);
        paths.push(filePath);
      }
      await page.getByLabel('Choose files to upload').setInputFiles(paths);
      await expect(
        page.getByText('Perjanjian Jual Beli Tanah.pdf'),
      ).toBeVisible({ timeout: 15_000 });
      // The batch starts on the footer commit — files only queue on drop.
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Upload', exact: true })
        .click();
      await expect(page.getByRole('progressbar').first()).toBeVisible({
        timeout: 20_000,
      });
    },
    close: async () => {
      await page.unroute('**/capture-stall/*');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  });

  void matterList;
  // Round-2 supplementary evidence (non-gating): the mobile documents card
  // is below the fold in both prototype and product, so the gating captures
  // never frame it. These pairs — app and prototype, mobile light + dark —
  // scroll the Documents card into view so the owner can judge the mobile
  // list. They are written next to the review captures and never indexed.
  const prototypeHtml = resolve(
    fileURLToPath(import.meta.url),
    '../../../../docs/design/f4.1-prototype/source/prototype.html',
  );
  for (const state of ['empty', 'processing', 'ready'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      // App side, scrolled to the documents card. The theme must go through
      // the app's own mechanism AFTER navigation — a classList toggle on the
      // pre-navigation document is discarded by the navigation itself, which
      // is how the light pairs captured dark mode.
      await page.setViewportSize({ width: 390, height: 844 });
      env.state = state;
      await openMatter();
      await applyTheme(page, theme);
      await page
        .getByRole('heading', { name: 'Documents' })
        .first()
        .evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.evaluate(() => document.fonts.ready);
      await captureSupplementaryShot(
        page,
        `matter-documents-${state}-mobile-${theme}-app`,
      );
      // Prototype side, same scroll framing. A remote Linux browser cannot
      // resolve the host file: URL; the authoritative Linux prototype pairs
      // are the sheets visual-compare-prototype.mjs writes after this test.
      if (!process.env.PW_TEST_CONNECT_WS_ENDPOINT) {
        const proto = await page.context().newPage();
        await proto.setViewportSize({ width: 390, height: 844 });
        await proto.goto(
          `${pathToFileURL(prototypeHtml).href}?shot=1&m=1${theme === 'dark' ? '&theme=dark' : ''}#matter-documents-${state}`,
        );
        await proto.evaluate(() => document.fonts.ready);
        await proto.waitForTimeout(400);
        await proto
          .getByText('Documents', { exact: false })
          .first()
          .evaluate((el) => el.scrollIntoView({ block: 'start' }))
          .catch(() => undefined);
        await captureSupplementaryShot(
          proto,
          `matter-documents-${state}-mobile-${theme}-prototype`,
        );
        await proto.close();
      }
    }
  }
});
