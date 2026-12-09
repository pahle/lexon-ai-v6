// F7.2 task 13 — deterministic library payloads for the r21 capture states.
// The shell, auth, and organization are real; only the library/folder API
// surface is fixture-driven so names, counts, and timestamps are byte-stable
// on the Linux harness. Content mirrors the r21 prototype fixtures exactly
// where the wire contract carries the same fields.
import type { Page, Route } from '@playwright/test';

const base = Date.parse('2026-11-14T04:00:00.000Z'); // prototypeNow
const jakarta = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return new Date(base + (h - 11) * 3_600_000 + m * 60_000).toISOString();
};
const day = (minusDays: number) =>
  new Date(base - minusDays * 86_400_000).toISOString();

const id = (n: number) =>
  `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const docId = (n: number) =>
  `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const verId = (n: number) =>
  `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;

// Folder ids referenced by the capture scenarios (deep links, dialog paths).
export const F = {
  precedents: id(1),
  research: id(2),
  closing: id(3),
  termination: id(4),
  leases: id(5),
  deadlines: id(6),
  supreme: id(7),
  district: id(8),
  drafts: id(9),
  arbitration: id(10),
  contracts: id(11),
  litigation: id(12),
  employment: id(13),
  firmStandard: id(14),
  firmLitigation: id(15),
  firmCompliance: id(16),
  pleadings: id(17),
  evidence: id(18),
  clientDocs: id(19),
  deep: Array.from({ length: 10 }, (_, i) => id(30 + i)),
} as const;
export const DEEP_NAMES = [
  'Archive',
  '2024',
  'Claims',
  'Evidence',
  'Photos',
  'Site',
  'North',
  'Survey',
  'Final',
  'Signed',
];

const OWNER = '00000000-0000-4000-8000-000000000302'; // fixture Andi id shape

function folder(
  fid: string,
  name: string,
  parentId: string | null,
  directDocumentCount: number,
) {
  return {
    id: fid,
    parentId,
    name,
    directDocumentCount,
    createdByUserId: OWNER,
    createdAt: day(30),
    updatedAt: day(30),
  };
}

const DOCX =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function version(
  n: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: verId(n),
    versionNumber: 1,
    mediaType: 'application/pdf',
    sizeBytes: 184_320,
    status: 'ready',
    stage: null,
    reasonCode: null,
    pageCount: 8,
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
    uploadedByUserId: OWNER,
    uploadedByName: 'Andi Wijaya',
    createdAt: day(1),
    activatedAt: day(1),
    processedAt: day(1),
    ...overrides,
  };
}

const kb = (k: number) => k * 1024;
const mb = (m: number) => Math.round(m * 1024 * 1024);

function libDoc(
  n: number,
  displayName: string,
  at: string,
  sizeBytes: number,
  versionNumber = 1,
  mediaType = 'application/pdf',
  by: { id: string; name: string } = { id: OWNER, name: 'Andi Wijaya' },
) {
  return {
    id: docId(n),
    projectId: null,
    displayName,
    versionCount: versionNumber,
    currentVersion: version(n, {
      versionNumber,
      mediaType,
      sizeBytes,
      uploadedByUserId: by.id,
      uploadedByName: by.name,
    }),
    uploadedByUserId: by.id,
    uploadedByName: by.name,
    createdAt: at,
    updatedAt: at,
    folderId: null,
    libraryScope: 'personal',
    libraryKind: 'files',
    libraryOwnerUserId: OWNER,
  };
}

// r21 LIB_DOCS — personal Files root rows.
const FILES_DOCS = [
  libDoc(1, 'Putusan PN Jakarta Pusat 2019.pdf', jakarta('09:20'), mb(6.8)),
  libDoc(2, 'Checklist due diligence PT.docx', day(1), kb(184), 2, DOCX),
  libDoc(3, 'Analisis perjanjian franchise.docx', day(2), kb(246), 1, DOCX),
  libDoc(4, 'Putusan MA — pengalihan utang.pdf', day(4), mb(3.4)),
];
// r21 LIB_TEMPLATE_DOCS.
const TEMPLATE_DOCS = [
  libDoc(
    11,
    'Template Perjanjian Sewa.docx',
    jakarta('09:04'),
    kb(118),
    3,
    DOCX,
  ),
  libDoc(12, 'Template NDA timbal balik.docx', day(1), kb(96), 2, DOCX),
  libDoc(13, 'Template Surat Kuasa Khusus.docx', day(3), kb(84), 1, DOCX),
  libDoc(14, 'Template Perjanjian Jasa.pdf', day(6), kb(412)),
];
// r21 FIRM_DOCS — uploadedBy spans the firm cast.
const RINA = {
  id: '00000000-0000-4000-8000-000000000303',
  name: 'Rina Kusuma',
};
const DEWI = {
  id: '00000000-0000-4000-8000-000000000301',
  name: 'Dewi Lestari',
};
const FIRM_DOCS = [
  libDoc(
    21,
    'Klausul standar wanprestasi.docx',
    jakarta('08:52'),
    kb(102),
    4,
    DOCX,
    DEWI,
  ),
  libDoc(
    22,
    'Template engagement letter.pdf',
    day(1),
    kb(388),
    2,
    'application/pdf',
    DEWI,
  ),
  libDoc(
    23,
    'Panduan sita jaminan.pdf',
    day(2),
    mb(2.8),
    1,
    'application/pdf',
    RINA,
  ),
  libDoc(
    24,
    'Standar penandatanganan akta.docx',
    day(5),
    kb(146),
    1,
    DOCX,
    DEWI,
  ),
];
// r21 LIB_NESTED_DOCS — inside Precedents/Termination.
const NESTED_DOCS = [
  libDoc(31, 'Putusan PN Jakarta Pusat 2019.pdf', jakarta('09:20'), mb(6.8)),
  libDoc(32, 'Putusan PTUN 2021.pdf', day(1), mb(4.4)),
  libDoc(33, 'Ringkasan termination clause.docx', day(4), kb(112), 1, DOCX),
];
// r21 LIB_PRECEDENT_DOCS — inside Precedents.
const PRECEDENT_DOCS = [
  libDoc(41, 'Putusan wanprestasi 2021.pdf', jakarta('09:12'), mb(5.1)),
  libDoc(42, 'Contoh somasi wanprestasi.docx', day(1), kb(92), 2, DOCX),
  libDoc(43, 'Ringkasan kaidah wanprestasi.docx', day(3), kb(138), 1, DOCX),
];
// r21 LIB_SEARCH_RESULTS — flat filename matches for "perjanjian".
const SEARCH_DOCS = [
  libDoc(
    51,
    'Perjanjian kerja sama vendor.docx',
    jakarta('09:02'),
    kb(204),
    1,
    DOCX,
  ),
  libDoc(52, 'Analisis perjanjian franchise.docx', day(2), kb(246), 1, DOCX),
  libDoc(53, 'Perjanjian sewa ruko — notes.docx', day(5), kb(168), 2, DOCX),
];
// r21 matter rows inside the matter documents card: the same ready rows the
// matter captures carry, so the folders state composes familiar content.
const MATTER_DOCS = [
  libDoc(61, 'Perjanjian Jual Beli Tanah.pdf', jakarta('09:12'), mb(4.2), 2),
  libDoc(62, 'KTP Direksi — scan.pdf', jakarta('08:47'), mb(1.1)),
  libDoc(63, 'Akta Pendirian PT Sinar Abadi.docx', day(1), kb(312), 1, DOCX),
  libDoc(64, 'Bukti transfer DP.pdf', day(1), kb(860)),
  libDoc(65, 'Invoice scan.pdf', day(2), mb(2.0)),
].map((row) => ({
  ...row,
  projectId: '00000000-0000-4000-8000-000000000201',
  libraryScope: null,
  libraryKind: null,
  libraryOwnerUserId: null,
}));

function level(
  current: ReturnType<typeof folder> | null,
  breadcrumbs: { id: string; name: string }[],
  folders: ReturnType<typeof folder>[],
  documents: unknown[],
) {
  return {
    folder: current,
    breadcrumbs,
    folders,
    documents: { items: documents, pageInfo: { nextCursor: null } },
  };
}

const withContainer = (
  rows: unknown[],
  scope: 'personal' | 'firm',
  kind: 'files' | 'templates',
  folderId: string | null,
) =>
  rows.map((row) => ({
    ...(row as Record<string, unknown>),
    libraryScope: scope,
    libraryKind: kind,
    libraryOwnerUserId: scope === 'personal' ? OWNER : null,
    folderId,
  }));

/** The static fixture universe: tree levels keyed by `${scope}/${kind}/${folderId|root}`. */
function libraryLevels() {
  const crumb = (fid: string, name: string) => ({ id: fid, name });
  const levels = new Map<string, ReturnType<typeof level>>();
  const put = (
    scope: string,
    kind: string,
    folderId: string | null,
    value: ReturnType<typeof level>,
  ) => levels.set(`${scope}/${kind}/${folderId ?? 'root'}`, value);

  const precedents = folder(F.precedents, 'Precedents', null, 8);
  const research = folder(F.research, 'Research notes', null, 4);
  const closing = folder(F.closing, 'Closing checklists', null, 0);
  const termination = folder(F.termination, 'Termination', F.precedents, 8);
  const leases = folder(F.leases, 'Commercial leases', F.precedents, 5);
  const deadlines = folder(F.deadlines, 'Deadlines', F.precedents, 0);
  const arbitration = folder(F.arbitration, 'Arbitration', F.research, 0);

  put(
    'personal',
    'files',
    null,
    level(
      null,
      [],
      [precedents, research, closing],
      withContainer(FILES_DOCS, 'personal', 'files', null),
    ),
  );
  put(
    'personal',
    'files',
    F.precedents,
    level(
      precedents,
      [crumb(F.precedents, 'Precedents')],
      [termination, leases, deadlines],
      withContainer(PRECEDENT_DOCS, 'personal', 'files', F.precedents),
    ),
  );
  put(
    'personal',
    'files',
    F.termination,
    level(
      termination,
      [crumb(F.precedents, 'Precedents'), crumb(F.termination, 'Termination')],
      [
        folder(F.supreme, 'Supreme court', F.termination, 4),
        folder(F.district, 'District court', F.termination, 6),
        folder(F.drafts, 'Drafts', F.termination, 0),
      ],
      withContainer(NESTED_DOCS, 'personal', 'files', F.termination),
    ),
  );
  put(
    'personal',
    'files',
    F.research,
    level(research, [crumb(F.research, 'Research notes')], [arbitration], []),
  );
  put(
    'personal',
    'files',
    F.arbitration,
    level(
      arbitration,
      [
        crumb(F.research, 'Research notes'),
        crumb(F.arbitration, 'Arbitration'),
      ],
      [],
      [],
    ),
  );
  // The depth-refused chain: ten levels ending at 'Signed'.
  for (let depth = 0; depth < 10; depth += 1) {
    const fid = F.deep[depth]!;
    const parent = depth === 0 ? null : F.deep[depth - 1]!;
    const self = folder(fid, DEEP_NAMES[depth]!, parent, 0);
    const crumbs = DEEP_NAMES.slice(0, depth + 1).map((name, i) =>
      crumb(F.deep[i]!, name),
    );
    const children =
      depth < 9
        ? [folder(F.deep[depth + 1]!, DEEP_NAMES[depth + 1]!, fid, 0)]
        : [];
    put('personal', 'files', fid, level(self, crumbs, children, []));
  }

  put(
    'personal',
    'templates',
    null,
    level(
      null,
      [],
      [
        folder(F.contracts, 'Contracts', null, 6),
        folder(F.litigation, 'Litigation', null, 4),
        folder(F.employment, 'Employment', null, 3),
      ],
      withContainer(TEMPLATE_DOCS, 'personal', 'templates', null),
    ),
  );

  put(
    'firm',
    'files',
    null,
    level(
      null,
      [],
      [
        folder(F.firmStandard, 'Standard contracts', null, 9),
        folder(F.firmLitigation, 'Litigation practice', null, 5),
        folder(F.firmCompliance, 'Compliance', null, 2),
      ],
      withContainer(FIRM_DOCS, 'firm', 'files', null),
    ),
  );
  return levels;
}

/**
 * Intercepts the library tree/search/folder-mutation surface with the static
 * r21 fixture universe. `folderCreateError` switches POST /folders to a depth
 * refusal for the depth-refused capture; everything else falls through to the
 * real API (never reached by the scenarios).
 */
export async function installLibraryFixtures(
  page: Page,
  behavior: { folderCreateError?: () => boolean } = {},
) {
  const levels = libraryLevels();
  await page.route(
    /\/api\/library\/(personal|firm)\/(files|templates)\/folders(\?.*)?$/,
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const parts = url.pathname.split('/');
      const scope = parts[3]!;
      const kind = parts[4]!;
      const json = (status: number, body: unknown) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      if (request.method() === 'POST') {
        if (behavior.folderCreateError?.())
          return json(409, {
            error: {
              code: 'folder_depth_exceeded',
              message:
                'Folders can nest up to 10 levels. Choose a shallower parent folder.',
            },
          });
        const body = request.postDataJSON() as { name: string };
        return json(201, folder(id(90), body.name, null, 0));
      }
      if (request.method() !== 'GET') return route.continue();
      const folderId = url.searchParams.get('folderId');
      const key = `${scope}/${kind}/${folderId ?? 'root'}`;
      const found = levels.get(key);
      if (found) return json(200, found);
      // Unseeded levels are empty roots — the move picker only ever expands
      // seeded ones, and an empty honest level beats a 500 in a capture.
      return json(200, level(null, [], [], []));
    },
  );

  await page.route(
    /\/api\/library\/(personal|firm)\/(files|templates)\/documents(\?.*)?$/,
    async (route: Route) => {
      if (route.request().method() !== 'GET') return route.continue();
      // The search wire is strict: items carry exactly the document summary
      // plus nullable projectId/folderId — the library container fields the
      // tree levels require are rejected here, so they are stripped.
      const items = SEARCH_DOCS.map((row) => {
        const copy: Record<string, unknown> = { ...row };
        delete copy.libraryScope;
        delete copy.libraryKind;
        delete copy.libraryOwnerUserId;
        return copy;
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          pageInfo: { nextCursor: null },
        }),
      });
    },
  );

  await page.route(
    /\/api\/library\/(personal|firm)\/(files|templates)\/folders\/[0-9a-f-]{36}\/delete-counts/,
    async (route: Route) => {
      if (route.request().method() !== 'GET') return route.continue();
      // r21's folder-delete impact: "3 folders, 17 documents".
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ folderCount: 3, documentCount: 17 }),
      });
    },
  );

  await page.route(
    /\/api\/library\/(personal|firm)\/(files|templates)\/folders\/[0-9a-f-]{36}$/,
    async (route: Route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      const body = route.request().postDataJSON() as { name: string };
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(folder(id(91), body.name, null, 0)),
      });
    },
  );
}

/** The matter documents card folder level (r21 MATTER_FOLDERS + DOCS). */
export async function installMatterFolderFixtures(page: Page) {
  await page.route(
    /\/api\/projects\/[0-9a-f-]{36}\/folders(\?.*)?$/,
    async (route: Route) => {
      const request = route.request();
      if (request.method() !== 'GET') return route.continue();
      const url = new URL(request.url());
      if (url.searchParams.has('folderId'))
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(level(null, [], [], [])),
        });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          level(
            null,
            [],
            [
              folder(F.pleadings, 'Pleadings', null, 7),
              folder(F.evidence, 'Evidence', null, 5),
              folder(F.clientDocs, 'Client documents', null, 0),
            ],
            MATTER_DOCS,
          ),
        ),
      });
    },
  );
}
