import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import {
  createProjectScenario,
  projectDeny,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F8 task 4 owner ruling — the task-3 matrix now probes the controlled
// SECURITY DEFINER retrieval/read functions as lexon_app. lexon_app no longer
// has direct SELECT on document_chunks, so the predicate inside those functions
// is the enforcement mechanism on this path. The postgres superuser lane is
// retained only as a non-circularity control proving the seeded rows exist.

interface ChunkedDocumentSeed {
  documentId: string;
  versionId: string;
}

async function seedChunkedDocument(
  migrator: Queryable,
  input: {
    orgId: string;
    uploaderUserId: string;
    container:
      | { kind: 'project'; projectId: string }
      | { kind: 'personal'; ownerUserId: string }
      | { kind: 'firm' };
  },
): Promise<ChunkedDocumentSeed> {
  const seed = { documentId: randomUUID(), versionId: randomUUID() };
  const projectId =
    input.container.kind === 'project' ? input.container.projectId : null;
  const libraryScope =
    input.container.kind === 'project' ? null : input.container.kind;
  const libraryKind = input.container.kind === 'project' ? null : 'files';
  const libraryOwnerUserId =
    input.container.kind === 'personal' ? input.container.ownerUserId : null;
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'retrieval-seed.pdf',1)`,
    [
      input.orgId,
      seed.documentId,
      projectId,
      libraryScope,
      libraryKind,
      libraryOwnerUserId,
      input.uploaderUserId,
    ],
  );
  await migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'retrieval-seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),$4,'ready',$5)`,
    [
      input.orgId,
      seed.versionId,
      seed.documentId,
      `active/${seed.versionId}`,
      input.uploaderUserId,
    ],
  );
  await migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_vector,anchor)
     VALUES ($1,$2,0,$3,to_tsvector('english',$3),$4::jsonb)`,
    [
      input.orgId,
      seed.versionId,
      'synthetic retrieval seed text',
      JSON.stringify({ versionId: seed.versionId }),
    ],
  );
  return seed;
}

interface RetrievalCorpus {
  scenario: ProjectScenario;
  foreignScenario: ProjectScenario;
  otherProjectId: string;
  matter: ChunkedDocumentSeed;
  personal: ChunkedDocumentSeed;
  firm: ChunkedDocumentSeed;
  foreignMatter: ChunkedDocumentSeed;
}

async function seedRetrievalCorpus(
  pools: ReturnType<typeof createPlatformPools>,
): Promise<RetrievalCorpus> {
  const scenario = await createProjectScenario(pools);
  const foreignScenario = await createProjectScenario(pools);
  const otherProjectId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.projects(org_id,id,owner_user_id,name)
     VALUES ($1,$2,$3,'other matter')`,
    [scenario.orgId, otherProjectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.project_members(org_id,project_id,user_id,role)
     VALUES ($1,$2,$3,'editor')`,
    [scenario.orgId, otherProjectId, scenario.users.member],
  );
  const matter = await seedChunkedDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.owner,
    container: { kind: 'project', projectId: scenario.projectId },
  });
  const personal = await seedChunkedDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.member,
    container: { kind: 'personal', ownerUserId: scenario.users.member },
  });
  const firm = await seedChunkedDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.admin,
    container: { kind: 'firm' },
  });
  const foreignMatter = await seedChunkedDocument(pools.migrator, {
    orgId: foreignScenario.orgId,
    uploaderUserId: foreignScenario.users.owner,
    container: { kind: 'project', projectId: foreignScenario.projectId },
  });
  return {
    scenario,
    foreignScenario,
    otherProjectId,
    matter,
    personal,
    firm,
    foreignMatter,
  };
}

interface Claims {
  orgId: string | null;
  userId: string | null;
}

async function inClaimedTransaction<T>(
  client: Queryable,
  claims: Claims,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  await client.query(
    "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
    [claims.orgId ?? '', claims.userId ?? ''],
  );
  try {
    return await fn();
  } finally {
    // Read-only probes roll back so repeated claims never leak through the
    // pooled connection; rollback failure would poison the connection and is
    // deliberately not hidden from the test.
    await client.query('ROLLBACK');
  }
}

interface ControlledCoverage {
  total: number;
  indexed: number;
  pending: number;
  failed: number;
  ocr_incomplete: number;
}

interface ControlledMatch {
  documentId: string;
  documentVersionId: string;
  chunkIndex: number;
}

interface ControlledPayload {
  coverage: ControlledCoverage;
  matches: ControlledMatch[];
}

const EMPTY_CONTROLLED_PAYLOAD: ControlledPayload = {
  coverage: { total: 0, indexed: 0, pending: 0, failed: 0, ocr_incomplete: 0 },
  matches: [],
};

async function probeWithControlledSearch(
  client: Queryable,
  input: Claims & { documentId?: string },
): Promise<ControlledPayload> {
  return inClaimedTransaction(client, input, async () => {
    const result = await client.query<{ result: ControlledPayload }>(
      `SELECT ops.document_retrieval_search(
         websearch_to_tsquery('pg_catalog.english',$1),
         websearch_to_tsquery('app.lexon_indonesian',$1),
         $1,NULL,NULL,NULL,50,NULL,$2,$3,true,0.5
       ) AS result`,
      [
        'synthetic',
        input.documentId ?? null,
        input.documentId ? 'document' : null,
      ],
    );
    return result.rows[0]!.result;
  });
}

async function probeWithControlledChunkRead(
  client: Queryable,
  input: Claims & { versionId: string },
): Promise<number> {
  return inClaimedTransaction(client, input, async () => {
    const result = await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n
         FROM ops.document_chunk_read($1::uuid,0)`,
      [input.versionId],
    );
    return result.rows[0]!.n;
  });
}

function sortedMatchVersionIds(payload: ControlledPayload): string[] {
  return [
    ...new Set(payload.matches.map((match) => match.documentVersionId)),
  ].sort();
}

function postgresUrlFor(migratorUrl: string): string {
  const url = new URL(migratorUrl);
  url.username = 'postgres';
  return url.toString();
}

test('lexon_app cannot read document_chunks directly and controlled functions carry the hardened definer properties', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  try {
    const direct = await appClient
      .query('SELECT count(*) FROM app.document_chunks')
      .then(
        () => ({ code: null as string | null }),
        (error: unknown) => ({
          code: (error as { code?: string }).code ?? null,
        }),
      );
    expect(direct.code, 'direct chunk SELECT is permission-denied').toBe(
      '42501',
    );

    const functions = await pools.migrator.query<{
      name: string;
      owner: string;
      security_definer: boolean;
      config: string[] | null;
    }>(
      `SELECT p.proname AS name,r.rolname AS owner,p.prosecdef AS security_definer,p.proconfig AS config
         FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
        WHERE p.oid IN (
          'ops.document_chunk_read(uuid,integer)'::regprocedure,
          'ops.document_retrieval_search(tsquery,tsquery,text,numeric,uuid,integer,integer,uuid,uuid,text,boolean,double precision)'::regprocedure
        )
        ORDER BY p.proname`,
    );
    expect(functions.rows).toEqual([
      {
        name: 'document_chunk_read',
        owner: 'lexon_migrator',
        security_definer: true,
        config: ['search_path=pg_catalog, app, ops, pg_temp'],
      },
      {
        name: 'document_retrieval_search',
        owner: 'lexon_migrator',
        security_definer: true,
        config: ['search_path=pg_catalog, app, ops, pg_temp'],
      },
    ]);
  } finally {
    appClient.release();
    await pools.close();
  }
});

test('controlled retrieval admits exactly matter, own personal, and firm library chunks for authorized readers', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  const admin = await openBackendClient(postgresUrlFor(services.migratorUrl));
  try {
    const corpus = await seedRetrievalCorpus(pools);
    // Non-circularity control: the superuser lane is independent of every
    // tenant predicate and proves the rows used below really exist.
    const unfilteredChunkCount = await inClaimedTransaction(
      admin,
      { orgId: null, userId: null },
      async () =>
        (
          await admin.query<{ n: number }>(
            `SELECT count(*)::integer AS n FROM app.document_chunks
              WHERE document_version_id=$1`,
            [corpus.personal.versionId],
          )
        ).rows[0]!.n,
    );
    expect(unfilteredChunkCount, 'superuser control sees the seed row').toBe(1);

    const cases = [
      {
        name: 'project-role reader',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.viewer,
        },
        expected: [corpus.matter.versionId, corpus.firm.versionId],
        readableVersionId: corpus.matter.versionId,
      },
      {
        name: 'personal-owner reader',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.member,
        },
        expected: [corpus.personal.versionId, corpus.firm.versionId],
        readableVersionId: corpus.personal.versionId,
      },
    ];
    for (const item of cases) {
      const payload = await probeWithControlledSearch(appClient, item.claims);
      expect(
        sortedMatchVersionIds(payload),
        `${item.name}: controlled retrieval exposes exactly the authorized versions`,
      ).toEqual([...item.expected].sort());
      expect(
        payload.coverage.total,
        `${item.name}: coverage is computed after authorization`,
      ).toBe(item.expected.length);
      expect(
        await probeWithControlledChunkRead(appClient, {
          ...item.claims,
          versionId: item.readableVersionId,
        }),
        `${item.name}: narrow chunk read admits the same authorized row`,
      ).toBe(1);
    }
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});

test('controlled retrieval negative matrix is existence-hiding and fail-closed, including zero-context', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  const admin = await openBackendClient(postgresUrlFor(services.migratorUrl));
  try {
    const corpus = await seedRetrievalCorpus(pools);
    await projectDeny(pools.migrator, {
      orgId: corpus.scenario.orgId,
      projectId: corpus.scenario.projectId,
      userId: corpus.scenario.users.editor,
      setByUserId: corpus.scenario.users.admin,
    });

    const cases = [
      {
        name: 'cross-tenant',
        claims: {
          orgId: corpus.foreignScenario.orgId,
          userId: corpus.scenario.users.viewer,
        },
        targetDocumentId: corpus.foreignMatter.documentId,
        targetVersionId: corpus.foreignMatter.versionId,
      },
      {
        name: 'cross-matter',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.member,
        },
        targetDocumentId: corpus.matter.documentId,
        targetVersionId: corpus.matter.versionId,
      },
      {
        name: "colleague's personal library",
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.viewer,
        },
        targetDocumentId: corpus.personal.documentId,
        targetVersionId: corpus.personal.versionId,
      },
      {
        name: 'firm library as non-member',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.outsider,
        },
        targetDocumentId: corpus.firm.documentId,
        targetVersionId: corpus.firm.versionId,
      },
      {
        name: 'ethical-wall-denied matter',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.editor,
        },
        targetDocumentId: corpus.matter.documentId,
        targetVersionId: corpus.matter.versionId,
      },
    ];

    for (const item of cases) {
      // Non-circularity control for every denied target.
      expect(
        (
          await admin.query<{ n: number }>(
            'SELECT count(*)::integer AS n FROM app.document_chunks WHERE document_version_id=$1',
            [item.targetVersionId],
          )
        ).rows[0]!.n,
        `${item.name}: denied target exists`,
      ).toBe(1);
      const denied = await probeWithControlledSearch(appClient, {
        ...item.claims,
        documentId: item.targetDocumentId,
      });
      const missing = await probeWithControlledSearch(appClient, {
        ...item.claims,
        documentId: randomUUID(),
      });
      expect(denied, `${item.name}: controlled search rows/count`).toEqual(
        EMPTY_CONTROLLED_PAYLOAD,
      );
      expect(
        denied,
        `${item.name}: controlled search is indistinguishable from nonexistence`,
      ).toEqual(missing);
      expect(
        await probeWithControlledChunkRead(appClient, {
          ...item.claims,
          versionId: item.targetVersionId,
        }),
        `${item.name}: narrow chunk read hides the denied row`,
      ).toBe(0);
    }

    // Departed personal owners lose access even if their rows remain.
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [corpus.scenario.orgId, corpus.scenario.users.member],
    );
    const departedPayload = await probeWithControlledSearch(appClient, {
      orgId: corpus.scenario.orgId,
      userId: corpus.scenario.users.member,
      documentId: corpus.personal.documentId,
    });
    expect(departedPayload, 'departed personal owner').toEqual(
      EMPTY_CONTROLLED_PAYLOAD,
    );

    const zeroContexts = [
      {
        name: 'no tenant claims',
        claims: { orgId: null, userId: null },
      },
      {
        name: 'organization without user',
        claims: { orgId: corpus.scenario.orgId, userId: null },
      },
      {
        name: 'user without organization',
        claims: { orgId: null, userId: corpus.scenario.users.viewer },
      },
    ];
    const targets = [
      ['matter', corpus.matter.documentId, corpus.matter.versionId],
      [
        'personal library',
        corpus.personal.documentId,
        corpus.personal.versionId,
      ],
      ['firm library', corpus.firm.documentId, corpus.firm.versionId],
    ] as const;
    for (const context of zeroContexts) {
      for (const [targetName, documentId, versionId] of targets) {
        const payload = await probeWithControlledSearch(appClient, {
          ...context.claims,
          documentId,
        });
        expect(
          payload,
          `${context.name}: controlled search hides ${targetName}`,
        ).toEqual(EMPTY_CONTROLLED_PAYLOAD);
        expect(
          await probeWithControlledChunkRead(appClient, {
            ...context.claims,
            versionId,
          }),
          `${context.name}: narrow chunk read hides ${targetName}`,
        ).toBe(0);
      }
    }
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});
