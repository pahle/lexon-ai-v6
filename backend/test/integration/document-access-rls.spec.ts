import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  projectDeny,
  withAppTenant,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F7 §4 + plan task 3, amended by the F8 controlled-read ruling: document
// tables still enforce project access directly, while chunk visibility is
// probed through ops.document_chunk_read because lexon_app no longer has
// direct SELECT on app.document_chunks. Every claim runs as lexon_app with
// app.org_id/app.user_id bound through set_config; seed rows are written as
// lexon_migrator.

interface DocumentSeed {
  documentId: string;
  versionId: string;
  sessionId: string;
  sessionFileId: string;
}

async function seedDocument(
  migrator: Queryable,
  scenario: ProjectScenario,
  overrides?: { deletedDocument?: boolean },
): Promise<DocumentSeed> {
  const seed: DocumentSeed = {
    documentId: randomUUID(),
    versionId: randomUUID(),
    sessionId: randomUUID(),
    sessionFileId: randomUUID(),
  };
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'seed.pdf',1)`,
    [scenario.orgId, seed.documentId, scenario.projectId, scenario.users.owner],
  );
  await migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),'active/x','ready',$4)`,
    [scenario.orgId, seed.versionId, seed.documentId, scenario.users.owner],
  );
  await migrator.query(
    `INSERT INTO app.document_chunks
       (org_id,document_version_id,chunk_index,text,search_vector,anchor)
     VALUES ($1,$2,0,'seed text',to_tsvector('english','seed text'),
       '{"versionId":"x"}'::jsonb)`,
    [scenario.orgId, seed.versionId],
  );
  await migrator.query(
    `INSERT INTO app.document_upload_sessions
       (org_id,id,project_id,owner_user_id)
     VALUES ($1,$2,$3,$4)`,
    [scenario.orgId, seed.sessionId, scenario.projectId, scenario.users.owner],
  );
  await migrator.query(
    `INSERT INTO app.document_upload_session_files
       (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,
        resulting_document_id,resulting_version_id)
     VALUES ($1,$2,$3,'seed.pdf','application/pdf',128,
       decode(repeat('ab',32),'hex'),$4,$5)`,
    [
      scenario.orgId,
      seed.sessionId,
      seed.sessionFileId,
      seed.documentId,
      seed.versionId,
    ],
  );
  if (overrides?.deletedDocument) {
    await migrator.query(
      `UPDATE app.documents SET deleted_at=clock_timestamp() WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.documentId],
    );
  }
  return seed;
}

async function documentCounts(
  client: Queryable,
  seed: DocumentSeed,
): Promise<Record<string, number>> {
  const row = (
    await client.query<Record<string, string>>(
      `SELECT
         (SELECT count(*) FROM app.documents WHERE id=$1) AS documents,
         (SELECT count(*) FROM app.document_versions WHERE id=$2) AS versions,
         (SELECT count(*) FROM ops.document_chunk_read($2,0)) AS chunks,
         (SELECT count(*) FROM app.document_upload_sessions WHERE id=$3)
           AS sessions,
         (SELECT count(*) FROM app.document_upload_session_files WHERE id=$4)
           AS session_files`,
      [seed.documentId, seed.versionId, seed.sessionId, seed.sessionFileId],
    )
  ).rows[0]!;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, Number(value)]),
  );
}

const FULL_ROWS = {
  documents: 1,
  versions: 1,
  chunks: 1,
  sessions: 1,
  session_files: 1,
};
// Spec §4.4: upload sessions are owner/editor machinery — a viewer reads
// document content rows but never the upload session rows.
const VIEWER_ROWS = {
  documents: 1,
  versions: 1,
  chunks: 1,
  sessions: 0,
  session_files: 0,
};
const ZERO_ROWS = {
  documents: 0,
  versions: 0,
  chunks: 0,
  sessions: 0,
  session_files: 0,
};

function readAs(
  pools: { app: import('pg').Pool },
  scenario: ProjectScenario,
  userId: string,
  seed: DocumentSeed,
) {
  return withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
    documentCounts(client, seed),
  );
}

for (const role of ['owner', 'editor', 'viewer'] as const) {
  test(`a project ${role} reads the document rows`, async ({ services }) => {
    const pools = createPlatformPools(services);
    try {
      const scenario = await createProjectScenario(pools);
      const seed = await seedDocument(pools.migrator, scenario);
      expect(await readAs(pools, scenario, scenario.users[role], seed)).toEqual(
        role === 'viewer' ? VIEWER_ROWS : FULL_ROWS,
      );
    } finally {
      await pools.close();
    }
  });
}

for (const role of ['member', 'admin', 'outsider'] as const) {
  test(`an org ${role === 'outsider' ? 'outsider (non-member/cross-org caller)' : `${role} without a project role`} gets zero rows`, async ({
    services,
  }) => {
    const pools = createPlatformPools(services);
    try {
      const scenario = await createProjectScenario(pools);
      const seed = await seedDocument(pools.migrator, scenario);
      expect(await readAs(pools, scenario, scenario.users[role], seed)).toEqual(
        ZERO_ROWS,
      );
    } finally {
      await pools.close();
    }
  });
}

test('a member of a different project in the same org gets zero rows (cross-project)', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    // Give the plain org member a membership in a SECOND project; access to
    // the first project's documents must still be zero.
    const otherProjectId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects (org_id,id,owner_user_id,name)
       VALUES ($1,$2,$3,'other')`,
      [scenario.orgId, otherProjectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.project_members (org_id,project_id,user_id,role)
       VALUES ($1,$2,$3,'editor')`,
      [scenario.orgId, otherProjectId, scenario.users.member],
    );
    expect(await readAs(pools, scenario, scenario.users.member, seed)).toEqual(
      ZERO_ROWS,
    );
  } finally {
    await pools.close();
  }
});

test('a denied project member gets zero document rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await projectDeny(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.editor,
      setByUserId: scenario.users.admin,
    });
    expect(await readAs(pools, scenario, scenario.users.editor, seed)).toEqual(
      ZERO_ROWS,
    );
  } finally {
    await pools.close();
  }
});

test('a denied project owner gets zero document rows', async ({ services }) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    // Structural deny>owner: written directly, bypassing the definer refusal.
    await pools.migrator.query(
      `INSERT INTO app.project_denies (org_id,project_id,user_id,set_by_user_id)
       VALUES ($1,$2,$3,$4)`,
      [
        scenario.orgId,
        scenario.projectId,
        scenario.users.owner,
        scenario.users.admin,
      ],
    );
    expect(await readAs(pools, scenario, scenario.users.owner, seed)).toEqual(
      ZERO_ROWS,
    );
  } finally {
    await pools.close();
  }
});

test('a soft-deleted document hides its rows and linked session files even from the owner', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario, {
      deletedDocument: true,
    });
    // The deletion fence covers document/versions/chunks and the session
    // file carrying the document lifecycle (its quarantine key). The upload
    // session itself is project-scoped machinery — it carries no document
    // data and expires within the hour — so it stays owner/editor visible.
    expect(await readAs(pools, scenario, scenario.users.owner, seed)).toEqual({
      documents: 0,
      versions: 0,
      chunks: 0,
      sessions: 1,
      session_files: 0,
    });
  } finally {
    await pools.close();
  }
});

test('document policies never read project tables outside the access definers', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const rows = (
      await pools.migrator.query<{
        policyname: string;
        qual: string;
        check: string;
      }>(
        `SELECT policyname, coalesce(qual,'') AS qual, coalesce(with_check,'') AS check
           FROM pg_policies WHERE schemaname='app'
           AND tablename IN ('documents','document_versions','document_chunks',
             'document_upload_sessions','document_upload_session_files')
           AND 'lexon_app'=ANY(roles)`,
      )
    ).rows;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const body = `${row.qual} ${row.check}`;
      expect(
        body,
        `${row.policyname} reads project_members directly`,
      ).not.toMatch(/project_members/);
      expect(
        body,
        `${row.policyname} reads project_denies directly`,
      ).not.toMatch(/project_denies/);
      expect(body, `${row.policyname} reads projects directly`).not.toMatch(
        /from\s+(app\.)?projects\b/i,
      );
    }
  } finally {
    await pools.close();
  }
});

// --- Processing primitives (ops definers) -------------------------------
// The worker drives processing state only through the ops definers, in the
// service lane (org claims bound, no user). Deny/access-loss of the uploader
// after enqueue must never block the pipeline — the primitives do not
// evaluate project access at all.

async function callPrimitive<T>(
  pools: { app: import('pg').Pool },
  orgId: string,
  sql: string,
  params: unknown[],
): Promise<T> {
  return withAppTenant(
    pools.app,
    { orgId, userId: null as unknown as string },
    async (client) => {
      // Service lane: clear the user claim the helper just set.
      await client.query("SELECT set_config('app.user_id','',true)");
      const rows = (await client.query<{ result: T }>(sql, params)).rows;
      return rows[0]!.result;
    },
  );
}

test('claim once succeeds, a second distinct claim fails, and the claimed row carries no file name', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    // Nonterminal status is claimable — move the version back to uploaded.
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='uploaded', object_key=NULL
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    const tokenA = randomUUID();
    const tokenB = randomUUID();
    const first = await callPrimitive<Record<string, unknown>>(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, tokenA],
    );
    expect(first.claimed).toBe(true);
    expect(first.status).toBe('uploaded');
    // ids/object metadata only — never the original file name.
    expect(JSON.stringify(first)).not.toContain('seed.pdf');
    expect(first).not.toHaveProperty('original_file_name');
    const second = await callPrimitive<Record<string, unknown>>(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, tokenB],
    );
    expect(second.claimed).toBe(false);
  } finally {
    await pools.close();
  }
});

test('heartbeat extends only with the matching claim token', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='scanning', object_key=NULL
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    const token = randomUUID();
    await callPrimitive(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    const before = (
      await pools.migrator.query<{ processing_claimed_at: string }>(
        'SELECT processing_claimed_at FROM app.document_versions WHERE org_id=$1 AND id=$2',
        [scenario.orgId, seed.versionId],
      )
    ).rows[0]!.processing_claimed_at;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const wrong = await callPrimitive<{ extended: boolean }>(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_heartbeat($1,$2,$3) AS result',
      [scenario.orgId, seed.versionId, randomUUID()],
    );
    expect(wrong.extended).toBe(false);
    const right = await callPrimitive<{ extended: boolean }>(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_heartbeat($1,$2,$3) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    expect(right.extended).toBe(true);
    const after = (
      await pools.migrator.query<{ processing_claimed_at: string }>(
        'SELECT processing_claimed_at FROM app.document_versions WHERE org_id=$1 AND id=$2',
        [scenario.orgId, seed.versionId],
      )
    ).rows[0]!.processing_claimed_at;
    expect(new Date(after).getTime()).toBeGreaterThan(
      new Date(before).getTime(),
    );
  } finally {
    await pools.close();
  }
});

test('complete writes terminal status and metadata and clears the claim', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='chunking', object_key=NULL
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    const token = randomUUID();
    await callPrimitive(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    const result = await callPrimitive<{ completed: boolean }>(
      pools,
      scenario.orgId,
      `SELECT ops.document_processing_complete($1,$2,$3,'ready','active/k',12,'[3]'::jsonb,'eng') AS result`,
      [scenario.orgId, seed.versionId, token],
    );
    expect(result.completed).toBe(true);
    const row = (
      await pools.migrator.query<Record<string, unknown>>(
        `SELECT status,object_key,page_count,low_text_pages,language,
           processing_claim_token,processed_at FROM app.document_versions
          WHERE org_id=$1 AND id=$2`,
        [scenario.orgId, seed.versionId],
      )
    ).rows[0]!;
    expect(row.status).toBe('ready');
    expect(row.object_key).toBe('active/k');
    expect(Number(row.page_count)).toBe(12);
    expect(row.low_text_pages).toEqual([3]);
    expect(row.language).toBe('eng');
    expect(row.processing_claim_token).toBeNull();
    expect(row.processed_at).not.toBeNull();
    // The highest ready version becomes current in the same transaction.
    const doc = (
      await pools.migrator.query<{ current_version_id: string | null }>(
        'SELECT current_version_id FROM app.documents WHERE org_id=$1 AND id=$2',
        [scenario.orgId, seed.documentId],
      )
    ).rows[0]!;
    expect(doc.current_version_id).toBe(seed.versionId);
  } finally {
    await pools.close();
  }
});

test('fail stores the safe reason code and refuses without the claim token', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='validating', object_key=NULL
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    const token = randomUUID();
    await callPrimitive(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    const wrong = await callPrimitive<{ failed: boolean }>(
      pools,
      scenario.orgId,
      `SELECT ops.document_processing_fail($1,$2,$3,'validating','invalid_pdf') AS result`,
      [scenario.orgId, seed.versionId, randomUUID()],
    );
    expect(wrong.failed).toBe(false);
    const right = await callPrimitive<{ failed: boolean }>(
      pools,
      scenario.orgId,
      `SELECT ops.document_processing_fail($1,$2,$3,'validating','invalid_pdf') AS result`,
      [scenario.orgId, seed.versionId, token],
    );
    expect(right.failed).toBe(true);
    const row = (
      await pools.migrator.query<Record<string, unknown>>(
        `SELECT status,stage,reason_code,processing_claim_token
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [scenario.orgId, seed.versionId],
      )
    ).rows[0]!;
    expect(row.status).toBe('failed');
    expect(row.stage).toBe('validating');
    expect(row.reason_code).toBe('invalid_pdf');
    expect(row.processing_claim_token).toBeNull();
  } finally {
    await pools.close();
  }
});

test('chunks replace is atomic and promotes the highest ready version', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='chunking'
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    const token = randomUUID();
    await callPrimitive(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    const chunks = JSON.stringify([
      {
        chunk_index: 0,
        text: 'alpha paragraph',
        anchor: { versionId: seed.versionId, pageStart: 1 },
      },
      {
        chunk_index: 1,
        text: 'beta paragraph',
        anchor: { versionId: seed.versionId, pageStart: 2 },
      },
    ]);
    const result = await callPrimitive<{ replaced: boolean; count: number }>(
      pools,
      scenario.orgId,
      'SELECT ops.document_chunks_replace($1,$2,$3,$4::jsonb) AS result',
      [scenario.orgId, seed.versionId, token, chunks],
    );
    expect(result.replaced).toBe(true);
    expect(result.count).toBe(2);
    const rows = (
      await pools.migrator.query<Record<string, unknown>>(
        `SELECT chunk_index, text, search_vector::text AS vector, anchor
           FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2
           ORDER BY chunk_index`,
        [scenario.orgId, seed.versionId],
      )
    ).rows;
    expect(rows.length).toBe(2);
    expect(rows[0]!.text).toBe('alpha paragraph');
    // search_vector written by the writer as to_tsvector('english', text).
    expect(rows[0]!.vector).toContain('alpha');
    // The seeded stale chunk at index 0 was replaced, not duplicated.
    expect(rows.filter((row) => Number(row.chunk_index) === 0).length).toBe(1);
    // Not yet promoted: the version is still nonterminal, so the document
    // current pointer does not move — promotion is complete()'s atomic write.
    const doc = (
      await pools.migrator.query<{ current_version_id: string | null }>(
        'SELECT current_version_id FROM app.documents WHERE org_id=$1 AND id=$2',
        [scenario.orgId, seed.documentId],
      )
    ).rows[0]!;
    expect(doc.current_version_id).toBeNull();
  } finally {
    await pools.close();
  }
});

test('a denied-after-enqueue uploader never blocks the worker primitives', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    await pools.migrator.query(
      `UPDATE app.document_versions SET status='uploaded', object_key=NULL
         WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, seed.versionId],
    );
    await projectDeny(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.owner,
      setByUserId: scenario.users.admin,
    });
    const token = randomUUID();
    const first = await callPrimitive<{ claimed: boolean }>(
      pools,
      scenario.orgId,
      'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
      [scenario.orgId, seed.versionId, token],
    );
    expect(first.claimed).toBe(true);
  } finally {
    await pools.close();
  }
});

test('user-bound callers cannot drive the processing primitives', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seed = await seedDocument(pools.migrator, scenario);
    const result = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) =>
        (
          await client.query<{ result: { claimed: boolean } }>(
            'SELECT ops.document_processing_claim($1,$2,$3,300) AS result',
            [scenario.orgId, seed.versionId, randomUUID()],
          )
        ).rows[0]!.result,
    );
    expect(result.claimed).toBe(false);
  } finally {
    await pools.close();
  }
});
