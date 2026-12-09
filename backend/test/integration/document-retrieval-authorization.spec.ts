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
import { buildAuthorizationPredicate } from '../../src/infrastructure/db/index.js';

// F8 task 3/S6 — the application predicate and the database chunk RLS are
// proven on the same rows in both directions. The predicate lane intentionally
// runs as the postgres superuser so RLS cannot mask an over-broad fragment;
// the RLS lane intentionally queries only app.document_chunks as lexon_app so
// the database policy alone decides visibility. Equality of the two row sets
// is the agreement proof.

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

interface ProbeResult {
  ids: string[];
  count: number;
}

const EMPTY_PROBE: ProbeResult = { ids: [], count: 0 };

function probeResult(row: {
  ids: string[];
  visible_count: number;
}): ProbeResult {
  return { ids: row.ids, count: row.visible_count };
}

async function probeWithPredicate(
  client: Queryable,
  input: Claims & {
    versionId?: string;
    predicateOrgId?: string;
    predicateUserId?: string;
  },
): Promise<ProbeResult> {
  const predicateOrgId = input.predicateOrgId ?? input.orgId;
  const predicateUserId = input.predicateUserId ?? input.userId;
  if (predicateOrgId === null || predicateUserId === null)
    throw new Error('Predicate probe requires a predicate identity');
  const authorization = buildAuthorizationPredicate({
    scope: 'document-retrieval',
    orgId: predicateOrgId,
    userId: predicateUserId,
    excludeDeleted: true,
  });
  const fragment = authorization.where('d', '$1', '$2');
  return inClaimedTransaction(client, input, async () => {
    const result = await client.query<{
      ids: string[];
      visible_count: number;
    }>(
      `SELECT COALESCE(
                array_agg(c.document_version_id::text ORDER BY c.document_version_id::text),
                ARRAY[]::text[]) AS ids,
              count(c.document_version_id)::integer AS visible_count
         FROM app.document_chunks c
         JOIN app.document_versions v
           ON v.org_id=c.org_id AND v.id=c.document_version_id
         JOIN app.documents d
           ON d.org_id=v.org_id AND d.id=v.document_id
        WHERE v.status='ready'
          AND (${fragment})
          AND ($3::uuid IS NULL OR v.id=$3::uuid)`,
      [predicateOrgId, predicateUserId, input.versionId ?? null],
    );
    return probeResult(result.rows[0]!);
  });
}

async function probeWithChunkRls(
  client: Queryable,
  input: Claims & { versionId?: string },
): Promise<ProbeResult> {
  return inClaimedTransaction(client, input, async () => {
    const result = await client.query<{
      ids: string[];
      visible_count: number;
    }>(
      `SELECT COALESCE(
                array_agg(c.document_version_id::text ORDER BY c.document_version_id::text),
                ARRAY[]::text[]) AS ids,
              count(c.document_version_id)::integer AS visible_count
         FROM app.document_chunks c
        WHERE ($1::uuid IS NULL OR c.document_version_id=$1::uuid)`,
      [input.versionId ?? null],
    );
    return probeResult(result.rows[0]!);
  });
}

function postgresUrlFor(migratorUrl: string): string {
  const url = new URL(migratorUrl);
  url.username = 'postgres';
  return url.toString();
}

test('document-retrieval predicate admits matter, own personal, and firm library chunks in agreement with chunk RLS', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  const admin = await openBackendClient(postgresUrlFor(services.migratorUrl));
  try {
    const corpus = await seedRetrievalCorpus(pools);
    // Harness proof: the postgres superuser lane really is independent of
    // RLS even with empty claims. Without this control, an over-broad
    // predicate could be accidentally masked by the database policy and the
    // agreement assertion below would be circular.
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
    expect(
      unfilteredChunkCount,
      'postgres predicate-proof lane bypasses chunk RLS',
    ).toBe(1);
    const cases = [
      {
        name: 'project-role reader',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.viewer,
        },
        expected: [corpus.matter.versionId, corpus.firm.versionId],
      },
      {
        name: 'personal-owner reader',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.member,
        },
        expected: [corpus.personal.versionId, corpus.firm.versionId],
      },
    ];
    for (const item of cases) {
      const predicateProbe = await probeWithPredicate(admin, item.claims);
      const rlsProbe = await probeWithChunkRls(appClient, item.claims);
      expect(
        predicateProbe.ids,
        `${item.name}: predicate exposes exactly the authorized versions`,
      ).toEqual([...item.expected].sort());
      expect(predicateProbe.count, `${item.name}: predicate count`).toBe(
        item.expected.length,
      );
      expect(
        rlsProbe,
        `${item.name}: chunk RLS and predicate row sets agree`,
      ).toEqual(predicateProbe);
    }
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});

test('document-retrieval negative matrix returns zero rows and counts uniformly, including zero-context', async ({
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
        targetVersionId: corpus.foreignMatter.versionId,
      },
      {
        name: 'cross-matter',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.member,
        },
        targetVersionId: corpus.matter.versionId,
      },
      {
        name: "colleague's personal library",
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.viewer,
        },
        targetVersionId: corpus.personal.versionId,
      },
      {
        name: 'firm library as non-member',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.outsider,
        },
        targetVersionId: corpus.firm.versionId,
      },
      {
        name: 'ethical-wall-denied matter',
        claims: {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.editor,
        },
        targetVersionId: corpus.matter.versionId,
      },
    ];

    for (const item of cases) {
      const missingVersionId = randomUUID();
      const deniedPredicate = await probeWithPredicate(admin, {
        ...item.claims,
        versionId: item.targetVersionId,
      });
      const missingPredicate = await probeWithPredicate(admin, {
        ...item.claims,
        versionId: missingVersionId,
      });
      const deniedRls = await probeWithChunkRls(appClient, {
        ...item.claims,
        versionId: item.targetVersionId,
      });
      const missingRls = await probeWithChunkRls(appClient, {
        ...item.claims,
        versionId: missingVersionId,
      });
      // Existence-hiding uniformity: the predicate can control only the row
      // set and count, and both are byte-for-byte the same shape PostgreSQL
      // returns for a version id that does not exist at all.
      expect(deniedPredicate, `${item.name}: predicate rows/count`).toEqual(
        EMPTY_PROBE,
      );
      expect(deniedRls, `${item.name}: chunk RLS rows/count`).toEqual(
        EMPTY_PROBE,
      );
      expect(
        deniedPredicate,
        `${item.name}: predicate is indistinguishable from nonexistence`,
      ).toEqual(missingPredicate);
      expect(
        deniedRls,
        `${item.name}: RLS is indistinguishable from nonexistence`,
      ).toEqual(missingRls);
    }

    // 0074's personal-library semantics are stricter than the shorthand
    // "owner_user_id = user": the owner must still be a current org member.
    // The predicate must mirror that exactly or the application layer would
    // be broader than the database layer for retained departed-member rows.
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [corpus.scenario.orgId, corpus.scenario.users.member],
    );
    const departedClaims = {
      orgId: corpus.scenario.orgId,
      userId: corpus.scenario.users.member,
    };
    const departedPredicate = await probeWithPredicate(admin, {
      ...departedClaims,
      versionId: corpus.personal.versionId,
    });
    const departedRls = await probeWithChunkRls(appClient, {
      ...departedClaims,
      versionId: corpus.personal.versionId,
    });
    expect(departedPredicate, 'departed personal owner predicate').toEqual(
      EMPTY_PROBE,
    );
    expect(departedRls, 'departed personal owner RLS').toEqual(EMPTY_PROBE);

    // Zero-context is tested in all three partial shapes. Supplying a valid
    // org/user to the predicate parameters must not help when the transaction
    // claims are absent: org-only service lanes and user-only corruption both
    // fail closed. This is the case a literal owner/org-member fragment
    // without claim binding would leak through for firm libraries.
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
      ['matter', corpus.matter.versionId],
      ['personal library', corpus.personal.versionId],
      ['firm library', corpus.firm.versionId],
    ] as const;
    for (const context of zeroContexts) {
      for (const [targetName, versionId] of targets) {
        const predicateProbe = await probeWithPredicate(admin, {
          ...context.claims,
          predicateOrgId: corpus.scenario.orgId,
          predicateUserId: corpus.scenario.users.viewer,
          versionId,
        });
        const rlsProbe = await probeWithChunkRls(appClient, {
          ...context.claims,
          versionId,
        });
        expect(
          predicateProbe,
          `${context.name}: predicate hides ${targetName}`,
        ).toEqual(EMPTY_PROBE);
        expect(
          rlsProbe,
          `${context.name}: chunk RLS hides ${targetName}`,
        ).toEqual(EMPTY_PROBE);
      }
    }
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});
