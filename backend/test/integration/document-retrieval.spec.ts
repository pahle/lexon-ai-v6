import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenantSession,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  DocumentRetrievalService,
  DocumentRetrievalTimeoutError,
  type DocumentRetrievalPage,
} from '../../src/modules/documents/retrieval/document-retrieval.service.js';

interface SeedChunk {
  text: string;
  chunkIndex?: number;
  pageNo?: number | null;
  ocrLowConfidence?: boolean;
}

interface SeedDocumentInput {
  orgId: string;
  uploaderUserId: string;
  projectId?: string | null;
  libraryScope?: 'personal' | 'firm' | null;
  libraryOwnerUserId?: string | null;
  status?: string;
  displayName?: string;
  ocrState?: string;
  language?: string;
  chunks?: readonly SeedChunk[];
}

async function seedDocument(
  migrator: Queryable,
  input: SeedDocumentInput,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const projectId = input.projectId ?? null;
  const libraryScope = input.libraryScope ?? null;
  const libraryKind = libraryScope ? 'files' : null;
  const libraryOwnerUserId =
    libraryScope === 'personal'
      ? (input.libraryOwnerUserId ?? input.uploaderUserId)
      : null;
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)`,
    [
      input.orgId,
      documentId,
      projectId,
      libraryScope,
      libraryKind,
      libraryOwnerUserId,
      input.uploaderUserId,
      input.displayName ?? 'retrieval-spec.pdf',
    ],
  );
  await migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
     VALUES ($1,$2,$3,1,'retrieval-spec.pdf','application/pdf',1024,
       decode(repeat('ab',32),'hex'),$4,$5,$6,$7,$8)`,
    [
      input.orgId,
      versionId,
      documentId,
      `active/${versionId}`,
      input.status ?? 'ready',
      input.uploaderUserId,
      input.language ?? 'ind',
      input.ocrState ?? 'not_needed',
    ],
  );
  for (const [index, chunk] of (input.chunks ?? []).entries()) {
    const chunkIndex = chunk.chunkIndex ?? index;
    const searchConfig =
      input.language === 'ind' ? 'lexon_indonesian' : 'english';
    await migrator.query(
      `INSERT INTO app.document_chunks
         (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
       VALUES ($1,$2,$3,$4,$5,
         to_tsvector(CASE WHEN $5='lexon_indonesian'
           THEN 'app.lexon_indonesian'::regconfig ELSE 'pg_catalog.english'::regconfig END,$4),
         $6::jsonb,$7,$8)`,
      [
        input.orgId,
        versionId,
        chunkIndex,
        chunk.text,
        searchConfig,
        JSON.stringify({ versionId, chunkIndex }),
        chunk.pageNo ?? null,
        chunk.ocrLowConfidence ?? false,
      ],
    );
  }
  await migrator.query(
    'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
    [input.orgId, documentId, versionId],
  );
  return { documentId, versionId };
}

async function search(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
  userId: string,
  input: Parameters<DocumentRetrievalService['search']>[1],
): Promise<DocumentRetrievalPage> {
  const service = new DocumentRetrievalService();
  return withAppTenantSession(
    pools.app,
    { orgId: scenario.orgId, userId },
    (session) => service.search(session, input),
  );
}

test('bilingual legal abbreviation expansion recalls abbreviation-bearing and expansion-bearing content in both directions', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const abbreviation = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'UU mengatur ketenagakerjaan para pihak.' }],
    });
    const expansion = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'undang-undang mengatur ketenagakerjaan para pihak.' }],
    });
    const ppAbbreviation = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'PP tentang pelaksanaan kontrak.' }],
    });
    const ppExpansion = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'peraturan pemerintah tentang pelaksanaan kontrak.' }],
    });

    for (const query of ['UU', 'undang-undang']) {
      const page = await search(pools, scenario, scenario.users.viewer, {
        query,
        scope: 'matter',
        matterId: scenario.projectId,
      });
      expect(
        new Set(page.matches.map((match) => match.documentVersionId)),
      ).toEqual(new Set([abbreviation.versionId, expansion.versionId]));
      expect(page.expansionCount).toBe(1);
    }
    for (const query of ['PP', 'peraturan pemerintah']) {
      const page = await search(pools, scenario, scenario.users.viewer, {
        query,
        scope: 'matter',
        matterId: scenario.projectId,
      });
      expect(
        new Set(page.matches.map((match) => match.documentVersionId)),
      ).toEqual(new Set([ppAbbreviation.versionId, ppExpansion.versionId]));
      expect(page.expansionCount).toBe(1);
    }
  } finally {
    await pools.close();
  }
});

test('RRF merges one chunk present in both arms into one row with both arm ranks', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'Dalam pasal 12 ayat 1 diatur pembayaran termin.' }],
    });
    const page = await search(pools, scenario, scenario.users.viewer, {
      query: 'pasal 12',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    const rows = page.matches.filter(
      (match) => match.documentVersionId === seed.versionId,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]!.ftsRank).toEqual(expect.any(Number));
    expect(rows[0]!.trigramRank).toEqual(expect.any(Number));
    expect(Number(rows[0]!.rrfScore)).toBeGreaterThan(1 / 61);
  } finally {
    await pools.close();
  }
});

test('trigram arm catches a citation typo while the floor excludes garbage queries', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [
        { text: 'Dalam pasal 12 ayat 1 diatur pembayaran termin.' },
        {
          text: 'filler words neutral document text common clauses',
          chunkIndex: 1,
        },
      ],
    });
    const typo = await search(pools, scenario, scenario.users.viewer, {
      query: 'pasl',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(typo.matches.length).toBeGreaterThan(0);
    expect(typo.matches[0]!.ftsRank).toBeNull();
    expect(typo.matches[0]!.trigramRank).toEqual(expect.any(Number));
    for (const garbage of ['zxqvfr', 'pasl 99 zzzzz']) {
      const page = await search(pools, scenario, scenario.users.viewer, {
        query: garbage,
        scope: 'matter',
        matterId: scenario.projectId,
      });
      expect(page.matches, `garbage query ${garbage}`).toEqual([]);
    }
  } finally {
    await pools.close();
  }
});

test('coverage counts exact version states in explicit matter scope even when there are no matches', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const base = {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
    };
    const indexed = await seedDocument(pools.migrator, {
      ...base,
      displayName: 'indexed.pdf',
      chunks: [{ text: 'alpha' }],
    });
    const ocr = await seedDocument(pools.migrator, {
      ...base,
      displayName: 'ocr.pdf',
      ocrState: 'running',
      chunks: [{ text: 'beta' }],
    });
    const processing = await seedDocument(pools.migrator, { ...base, displayName: 'processing.pdf', status: 'scanning' });
    const failed = await seedDocument(pools.migrator, { ...base, displayName: 'failed.pdf', status: 'failed' });
    const blocked = await seedDocument(pools.migrator, { ...base, displayName: 'blocked.pdf', status: 'blocked' });
    const page = await search(pools, scenario, scenario.users.viewer, {
      query: 'no-such-retrieval-term',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(page.matches).toEqual([]);
    expect(page.coverage).toEqual({
      totalDocuments: 5,
      searchedDocuments: 2,
      processing: [{ documentId: processing.documentId, displayName: 'processing.pdf' }],
      failed: [
        { documentId: blocked.documentId, displayName: 'blocked.pdf' },
        { documentId: failed.documentId, displayName: 'failed.pdf' },
      ],
      ocrIncomplete: [{ documentId: ocr.documentId, displayName: 'ocr.pdf' }],
      newerProcessing: [],
    });
    expect(indexed.documentId).toBeTruthy();
  } finally {
    await pools.close();
  }
});

test('coverage uses the current readable version and reports a newer processing version separately', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'versioned-contract.pdf',
      chunks: [{ text: 'current readable contract text' }],
    });
    const newerVersionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
       VALUES ($1,$2,$3,2,'versioned-contract.pdf','application/pdf',1024,
         decode(repeat('ab',32),'hex'),NULL,'extracting',$4,'ind','not_needed')`,
      [scenario.orgId, newerVersionId, seeded.documentId, scenario.users.owner],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET version_count=2 WHERE org_id=$1 AND id=$2',
      [scenario.orgId, seeded.documentId],
    );
    const page = await search(pools, scenario, scenario.users.viewer, {
      query: 'no-such-retrieval-term',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(page.coverage).toEqual({
      totalDocuments: 1,
      searchedDocuments: 1,
      processing: [],
      failed: [],
      ocrIncomplete: [],
      newerProcessing: [
        {
          documentId: seeded.documentId,
          displayName: 'versioned-contract.pdf',
        },
      ],
    });
  } finally {
    await pools.close();
  }
});

test('keyset pagination is stable with no duplicate or missing rows across pages', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: Array.from({ length: 12 }, (_, index) => ({
        text: `pasal pagination synthetic clause ${index}`,
        chunkIndex: index,
      })),
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    const lengths: number[] = [];
    for (let pageIndex = 0; pageIndex < 3; pageIndex += 1) {
      const page = await search(pools, scenario, scenario.users.viewer, {
        query: 'pasal pagination',
        scope: 'matter',
        matterId: scenario.projectId,
        limit: 5,
        ...(cursor ? { cursor } : {}),
      });
      lengths.push(page.matches.length);
      seen.push(
        ...page.matches.map(
          (match) => `${match.documentVersionId}:${match.chunkIndex}`,
        ),
      );
      cursor = page.nextCursor ?? undefined;
    }
    expect(lengths).toEqual([5, 5, 2]);
    expect(new Set(seen).size).toBe(12);
    expect(cursor).toBeUndefined();
  } finally {
    await pools.close();
  }
});

test('explicit scope filters select matter, personal library, firm library, and one document in-query', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const text = 'scopefilter synthetic lexeme';
    const matter = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text }],
    });
    const personal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.viewer,
      libraryScope: 'personal',
      libraryOwnerUserId: scenario.users.viewer,
      chunks: [{ text }],
    });
    const firm = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.admin,
      libraryScope: 'firm',
      chunks: [{ text }],
    });
    const run = (input: Parameters<DocumentRetrievalService['search']>[1]) =>
      search(pools, scenario, scenario.users.viewer, input);
    expect(
      (await run({ query: 'scopefilter' })).matches
        .map((m) => m.documentVersionId)
        .sort(),
    ).toEqual([matter.versionId, personal.versionId, firm.versionId].sort());
    expect(
      (
        await run({
          query: 'scopefilter',
          scope: 'matter',
          matterId: scenario.projectId,
        })
      ).matches.map((m) => m.documentVersionId),
    ).toEqual([matter.versionId]);
    expect(
      (
        await run({ query: 'scopefilter', scope: 'personal_library' })
      ).matches.map((m) => m.documentVersionId),
    ).toEqual([personal.versionId]);
    expect(
      (await run({ query: 'scopefilter', scope: 'firm_library' })).matches.map(
        (m) => m.documentVersionId,
      ),
    ).toEqual([firm.versionId]);
    expect(
      (
        await run({
          query: 'scopefilter',
          scope: 'document',
          documentId: personal.documentId,
        })
      ).matches.map((m) => m.documentVersionId),
    ).toEqual([personal.versionId]);
  } finally {
    await pools.close();
  }
});

test('operator-safe expansion applies negation to the whole abbreviation group at execution time', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const base = {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
    };
    const expansionHit = await seedDocument(pools.migrator, {
      ...base,
      chunks: [{ text: 'alpha undang-undang forbidden' }],
    });
    const abbreviationHit = await seedDocument(pools.migrator, {
      ...base,
      chunks: [{ text: 'alpha UU forbidden' }],
    });
    const clean = await seedDocument(pools.migrator, {
      ...base,
      chunks: [{ text: 'alpha clean retained' }],
    });
    const page = await search(pools, scenario, scenario.users.viewer, {
      query: 'alpha - UU',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    const ids = page.matches.map((match) => match.documentVersionId);
    expect(ids).toEqual([clean.versionId]);
    expect(ids).not.toContain(expansionHit.versionId);
    expect(ids).not.toContain(abbreviationHit.versionId);
  } finally {
    await pools.close();
  }
});

test('statement timeout fails closed with a safe categorized error', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'timeout synthetic pasal 12 text' }],
    });
    const blocker = await pools.migrator.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        'LOCK TABLE app.document_chunks IN ACCESS EXCLUSIVE MODE',
      );
      await expect(
        search(pools, scenario, scenario.users.viewer, {
          query: 'pasal 12',
          scope: 'matter',
          matterId: scenario.projectId,
          statementTimeoutMs: 1,
        }),
      ).rejects.toBeInstanceOf(DocumentRetrievalTimeoutError);
    } finally {
      await blocker.query('ROLLBACK').catch(() => undefined);
      blocker.release();
    }
  } finally {
    await pools.close();
  }
});

test('C1 any-term retrieval matches documents containing any unquoted term while quoted phrases remain phrase tests', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const alphaOnly = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'alpha peminjaman dalam dokumen pertama' }],
    });
    const betaOnly = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'beta peminjaman dalam dokumen kedua' }],
    });
    const neither = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'gamma tanpa istilah yang diminta' }],
    });
    const anyTerm = await search(pools, scenario, scenario.users.viewer, {
      query: 'alpha beta',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(new Set(anyTerm.matches.map((match) => match.documentVersionId))).toEqual(
      new Set([alphaOnly.versionId, betaOnly.versionId]),
    );
    expect(anyTerm.matches.map((match) => match.documentVersionId)).not.toContain(
      neither.versionId,
    );

    const phraseSeed = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      chunks: [{ text: 'frasa alpha beta berurutan' }],
    });
    const phrase = await search(pools, scenario, scenario.users.viewer, {
      query: '"alpha beta"',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(new Set(phrase.matches.map((match) => match.documentVersionId))).toEqual(
      new Set([phraseSeed.versionId]),
    );
  } finally {
    await pools.close();
  }
});

test('C1 retrieval searches only current versions and treats tsquery metacharacters as leaf input', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const documentId = randomUUID();
    const oldVersion = randomUUID();
    const currentVersion = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count,current_version_id)
       VALUES ($1,$2,$3,$4,'versioned.pdf',2,NULL)`,
      [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
    );
    for (const [versionId, number] of [[oldVersion, 1], [currentVersion, 2]] as const)
      await pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
         VALUES ($1,$2,$3,$4,'versioned.pdf','application/pdf',1,decode(repeat('ab',32),'hex'),'x','ready',$5)`,
        [scenario.orgId, versionId, documentId, number, scenario.users.owner],
      );
    await pools.migrator.query('UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',[scenario.orgId,documentId,currentVersion]);
    await pools.migrator.query(
      `INSERT INTO app.document_chunks(org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor)
       VALUES ($1,$2,0,'old alpha beta superseded','lexon_indonesian',to_tsvector('app.lexon_indonesian','old alpha beta superseded'),'{}')`,
      [scenario.orgId, oldVersion],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_chunks(org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor)
       VALUES ($1,$2,0,'current alpha only','lexon_indonesian',to_tsvector('app.lexon_indonesian','current alpha only'),'{}')`,
      [scenario.orgId, currentVersion],
    );
    const page = await search(pools, scenario, scenario.users.viewer, {
      query: 'alpha beta',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(page.matches.map((match) => match.documentVersionId)).toEqual([currentVersion]);

    for (const injection of ['alpha & beta', 'alpha | beta', "'alpha':AB", '!alpha']) {
      const injected = await search(pools, scenario, scenario.users.viewer, {
        query: injection,
        scope: 'matter',
        matterId: scenario.projectId,
      });
      expect(injected.matches.every((match) => match.documentVersionId === currentVersion)).toBe(true);
    }
  } finally {
    await pools.close();
  }
});

test('negative tenancy matrix hides cross-tenant, cross-matter, walled, and colleague-personal documents uniformly', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const otherTenant = await createProjectScenario(pools);
    const text = 'negativematrix synthetic alpha';
    const control = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'negative-control.pdf',
      chunks: [{ text }],
    });
    await seedDocument(pools.migrator, {
      orgId: otherTenant.orgId,
      uploaderUserId: otherTenant.users.owner,
      projectId: otherTenant.projectId,
      displayName: 'cross-tenant-secret.pdf',
      chunks: [{ text }],
    });
    const otherMatterId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Other negative matter','NEG-002','litigation')`,
      [otherMatterId, scenario.orgId, scenario.users.owner],
    );
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: otherMatterId,
      displayName: 'cross-matter-secret.pdf',
      chunks: [{ text }],
    });
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.editor,
      libraryScope: 'personal',
      libraryOwnerUserId: scenario.users.editor,
      displayName: 'colleague-personal-secret.pdf',
      chunks: [{ text }],
    });

    const runViewer = (input: Parameters<DocumentRetrievalService['search']>[1]) =>
      search(pools, scenario, scenario.users.viewer, input);
    const visible = await runViewer({
      query: 'negativematrix alpha',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(visible.matches.map((match) => match.documentVersionId)).toEqual([
      control.versionId,
    ]);
    const serialized = JSON.stringify(visible);
    expect(serialized).not.toContain('cross-tenant-secret');
    expect(serialized).not.toContain('cross-matter-secret');
    expect(serialized).not.toContain('colleague-personal-secret');

    const crossMatter = await runViewer({
      query: 'negativematrix alpha',
      scope: 'matter',
      matterId: otherMatterId,
    });
    expect(crossMatter.matches).toEqual([]);
    expect(crossMatter.coverage.searchedDocuments).toBe(0);
    expect(JSON.stringify(crossMatter)).not.toContain('cross-matter-secret');

    const personalLibrary = await runViewer({
      query: 'negativematrix alpha',
      scope: 'personal_library',
    });
    expect(personalLibrary.matches).toEqual([]);
    expect(JSON.stringify(personalLibrary)).not.toContain('colleague-personal-secret');

    await pools.migrator.query(
      `INSERT INTO app.project_denies(org_id,project_id,user_id,set_by_user_id)
       VALUES ($1,$2,$3,$4)`,
      [scenario.orgId, scenario.projectId, scenario.users.viewer, scenario.users.owner],
    );
    const walled = await runViewer({
      query: 'negativematrix alpha',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(walled.matches).toEqual([]);
    expect(walled.coverage.searchedDocuments).toBe(0);
    expect(JSON.stringify(walled)).not.toContain('negative-control');

    const ownerAfterWall = await search(pools, scenario, scenario.users.owner, {
      query: 'negativematrix alpha',
      scope: 'matter',
      matterId: scenario.projectId,
    });
    expect(ownerAfterWall.matches.map((match) => match.documentVersionId)).toEqual([
      control.versionId,
    ]);
  } finally {
    await pools.close();
  }
});
