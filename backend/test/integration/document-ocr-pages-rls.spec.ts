import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import {
  createProjectScenario,
  projectDeny,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F8 owner-directed security fix: document_version_ocr_pages keeps direct
// lexon_app SELECT (unlike chunks, which moved behind controlled definers in
// 0081), so its container authorization must be enforced by the table's own
// RLS arms. These probes therefore query the table directly as lexon_app and
// use the postgres superuser lane only as a non-circularity control proving
// denied rows exist.

interface OcrDocumentSeed {
  documentId: string;
  versionId: string;
}

async function seedOcrDocument(
  migrator: Queryable,
  input: {
    orgId: string;
    uploaderUserId: string;
    container:
      | { kind: 'project'; projectId: string }
      | { kind: 'personal'; ownerUserId: string }
      | { kind: 'firm' };
  },
): Promise<OcrDocumentSeed> {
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
     VALUES ($1,$2,$3,$4,$5,$6,$7,'ocr-rls-seed.pdf',1)`,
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
     VALUES ($1,$2,$3,1,'ocr-rls-seed.pdf','application/pdf',128,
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
    `INSERT INTO app.document_version_ocr_pages
       (org_id,version_id,page_no,outcome,confidence)
     VALUES ($1,$2,1,'text',91)`,
    [input.orgId, seed.versionId],
  );
  return seed;
}

interface OcrCorpus {
  scenario: ProjectScenario;
  foreignScenario: ProjectScenario;
  matter: OcrDocumentSeed;
  personal: OcrDocumentSeed;
  firm: OcrDocumentSeed;
  foreignMatter: OcrDocumentSeed;
}

async function seedOcrCorpus(
  pools: ReturnType<typeof createPlatformPools>,
): Promise<OcrCorpus> {
  const scenario = await createProjectScenario(pools);
  const foreignScenario = await createProjectScenario(pools);
  // Cross-matter means "member of another matter", not merely "no role anywhere".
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
  const matter = await seedOcrDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.owner,
    container: { kind: 'project', projectId: scenario.projectId },
  });
  const personal = await seedOcrDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.member,
    container: { kind: 'personal', ownerUserId: scenario.users.member },
  });
  const firm = await seedOcrDocument(pools.migrator, {
    orgId: scenario.orgId,
    uploaderUserId: scenario.users.admin,
    container: { kind: 'firm' },
  });
  const foreignMatter = await seedOcrDocument(pools.migrator, {
    orgId: foreignScenario.orgId,
    uploaderUserId: foreignScenario.users.owner,
    container: { kind: 'project', projectId: foreignScenario.projectId },
  });
  return { scenario, foreignScenario, matter, personal, firm, foreignMatter };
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
    // pooled connection.
    await client.query('ROLLBACK');
  }
}

async function probeVisibleVersionIds(
  client: Queryable,
  claims: Claims,
  versionIds: readonly string[],
): Promise<string[]> {
  return inClaimedTransaction(client, claims, async () => {
    const result = await client.query<{ version_id: string }>(
      `SELECT DISTINCT version_id
         FROM app.document_version_ocr_pages
        WHERE version_id = ANY($1::uuid[])
        ORDER BY version_id`,
      [versionIds],
    );
    return result.rows.map((row) => row.version_id);
  });
}

async function probeOcrPageCount(
  client: Queryable,
  claims: Claims,
  versionId: string,
): Promise<number> {
  return inClaimedTransaction(client, claims, async () => {
    const result = await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n
         FROM app.document_version_ocr_pages
        WHERE version_id=$1`,
      [versionId],
    );
    return result.rows[0]!.n;
  });
}

function postgresUrlFor(migratorUrl: string): string {
  const url = new URL(migratorUrl);
  url.username = 'postgres';
  return url.toString();
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

test(
  'migration 0082 rewinds and replays the OCR-page library RLS arms newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lexon_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, cloneName);
    try {
      const migratorUrl = roleUrl(
        adminConnection,
        'lexon_migrator',
        password,
        cloneName,
      );
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertOcrPagesLibraryRls0082ForUpgradeTest?: (
            url: string,
          ) => Promise<void>;
        };
      expect(typeof provision.revertOcrPagesLibraryRls0082ForUpgradeTest).toBe(
        'function',
      );

      const policyNames = async (url: string) => {
        const client = await openBackendClient(url);
        try {
          return (
            await client.query<{ policyname: string }>(
              `SELECT policyname FROM pg_policies
                WHERE schemaname='app' AND tablename='document_version_ocr_pages'
                ORDER BY policyname`,
            )
          ).rows.map((row) => row.policyname);
        } finally {
          await client.end();
        }
      };
      const splitPolicies = [
        'document_version_ocr_pages_internal',
        'document_version_ocr_pages_library_access_select',
        'document_version_ocr_pages_project_access_select',
      ];
      const preMigrationPolicies = [
        'document_version_ocr_pages_access_select',
        'document_version_ocr_pages_internal',
      ];

      expect(await policyNames(migratorUrl)).toEqual(splitPolicies);
      await provision.revertOcrPagesLibraryRls0082ForUpgradeTest!(migratorUrl);
      expect(await policyNames(migratorUrl)).toEqual(preMigrationPolicies);

      await migrateDatabase(migratorUrl);
      expect(await policyNames(migratorUrl)).toEqual(splitPolicies);
    } finally {
      await dropDatabase(adminConnection, cloneName);
    }
  },
);

test('lexon_app keeps direct SELECT on document_version_ocr_pages', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  try {
    const direct = await appClient
      .query('SELECT count(*) FROM app.document_version_ocr_pages')
      .then(
        () => ({ code: null as string | null }),
        (error: unknown) => ({
          code: (error as { code?: string }).code ?? null,
        }),
      );
    expect(direct.code, 'OCR pages remain a direct user-lane table').toBeNull();
  } finally {
    appClient.release();
    await pools.close();
  }
});

test('OCR-page RLS admits exactly matter, own personal, and firm library readers', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  const admin = await openBackendClient(postgresUrlFor(services.migratorUrl));
  try {
    const corpus = await seedOcrCorpus(pools);
    const targetIds = [
      corpus.matter.versionId,
      corpus.personal.versionId,
      corpus.firm.versionId,
    ];
    // Non-circularity control: the superuser lane is independent of every
    // tenant predicate and proves the rows used below really exist.
    for (const versionId of [...targetIds, corpus.foreignMatter.versionId]) {
      expect(
        (
          await admin.query<{ n: number }>(
            'SELECT count(*)::integer AS n FROM app.document_version_ocr_pages WHERE version_id=$1',
            [versionId],
          )
        ).rows[0]!.n,
        'superuser control sees the seed row',
      ).toBe(1);
    }

    const cases = [
      {
        name: 'project owner',
        userId: corpus.scenario.users.owner,
        expected: [corpus.matter.versionId, corpus.firm.versionId],
      },
      {
        name: 'project editor',
        userId: corpus.scenario.users.editor,
        expected: [corpus.matter.versionId, corpus.firm.versionId],
      },
      {
        name: 'project viewer',
        userId: corpus.scenario.users.viewer,
        expected: [corpus.matter.versionId, corpus.firm.versionId],
      },
      {
        name: 'org admin without a project role',
        userId: corpus.scenario.users.admin,
        expected: [corpus.firm.versionId],
      },
      {
        name: 'personal owner and plain org member',
        userId: corpus.scenario.users.member,
        expected: [corpus.personal.versionId, corpus.firm.versionId],
      },
      {
        name: 'org outsider',
        userId: corpus.scenario.users.outsider,
        expected: [] as string[],
      },
    ];
    const matrix: Array<{ name: string; visible: string[] }> = [];
    for (const item of cases) {
      matrix.push({
        name: item.name,
        visible: await probeVisibleVersionIds(
          appClient,
          { orgId: corpus.scenario.orgId, userId: item.userId },
          targetIds,
        ),
      });
    }
    expect(matrix, 'positive/negative container visibility matrix').toEqual(
      cases.map((item) => ({
        name: item.name,
        visible: sorted(item.expected),
      })),
    );

    expect(
      await probeVisibleVersionIds(
        appClient,
        {
          orgId: corpus.foreignScenario.orgId,
          userId: corpus.foreignScenario.users.owner,
        },
        [corpus.foreignMatter.versionId],
      ),
      'foreign tenant positive control',
    ).toEqual([corpus.foreignMatter.versionId]);
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});

test('OCR-page RLS negative matrix is existence-hiding and fail-closed, including zero-context', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  const admin = await openBackendClient(postgresUrlFor(services.migratorUrl));
  try {
    const corpus = await seedOcrCorpus(pools);
    await projectDeny(pools.migrator, {
      orgId: corpus.scenario.orgId,
      projectId: corpus.scenario.projectId,
      userId: corpus.scenario.users.editor,
      setByUserId: corpus.scenario.users.admin,
    });

    const deniedCases = [
      {
        name: 'cross-tenant matter',
        claims: {
          orgId: corpus.foreignScenario.orgId,
          userId: corpus.foreignScenario.users.owner,
        },
        targetVersionId: corpus.matter.versionId,
      },
      {
        name: 'cross-tenant personal library',
        claims: {
          orgId: corpus.foreignScenario.orgId,
          userId: corpus.foreignScenario.users.owner,
        },
        targetVersionId: corpus.personal.versionId,
      },
      {
        name: 'cross-tenant firm library',
        claims: {
          orgId: corpus.foreignScenario.orgId,
          userId: corpus.foreignScenario.users.owner,
        },
        targetVersionId: corpus.firm.versionId,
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

    for (const item of deniedCases) {
      // Non-circularity control for every denied target.
      expect(
        (
          await admin.query<{ n: number }>(
            'SELECT count(*)::integer AS n FROM app.document_version_ocr_pages WHERE version_id=$1',
            [item.targetVersionId],
          )
        ).rows[0]!.n,
        `${item.name}: denied target exists`,
      ).toBe(1);
      expect(
        await probeOcrPageCount(appClient, item.claims, item.targetVersionId),
        `${item.name}: denied target returns zero rows`,
      ).toBe(0);
      expect(
        await probeOcrPageCount(appClient, item.claims, randomUUID()),
        `${item.name}: missing target is also zero rows`,
      ).toBe(0);
    }

    // Departed personal owners lose access even though the row remains.
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [corpus.scenario.orgId, corpus.scenario.users.member],
    );
    expect(
      await probeOcrPageCount(
        appClient,
        {
          orgId: corpus.scenario.orgId,
          userId: corpus.scenario.users.member,
        },
        corpus.personal.versionId,
      ),
      'departed personal owner',
    ).toBe(0);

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
        expect(
          await probeOcrPageCount(appClient, context.claims, versionId),
          `${context.name}: ${targetName} returns zero rows`,
        ).toBe(0);
      }
    }
  } finally {
    appClient.release();
    await admin.end();
    await pools.close();
  }
});
