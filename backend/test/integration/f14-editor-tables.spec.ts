import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';

const anchor = {
  v: 1,
  partName: '/word/document.xml',
  revisions: [
    {
      kind: 'insert',
      id: '12',
      author: 'Lexon AI',
      date: '2026-12-15T00:00:00.000Z',
      startParagraphId: '00ABCDEF',
      startOffset: 1,
      endParagraphId: '00ABCDEF',
      endOffset: 8,
    },
  ],
};

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'editor.docx',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'editor.docx',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       128,decode(repeat('ab',32),'hex'),'active/x','ready',$4)`,
    [scenario.orgId, versionId, documentId, scenario.users.owner],
  );
  return { documentId, versionId };
}

async function seedRows(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: ProjectScenario,
  ids: { documentId: string; versionId: string },
) {
  const editId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.document_working_drafts
       (org_id,document_id,user_id,base_version_id,object_key,size_bytes,sha256)
     VALUES ($1,$2,$3,$4,'draft/object',128,decode(repeat('ab',32),'hex'))`,
    [scenario.orgId, ids.documentId, scenario.users.owner, ids.versionId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_editor_locks
       (org_id,document_id,holder_user_id,lease_token,expires_at)
     VALUES ($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')`,
    [scenario.orgId, ids.documentId, scenario.users.owner, randomUUID()],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_edits
       (org_id,id,document_id,source_version_id,run_id,revision_anchor,status)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending')`,
    [
      scenario.orgId,
      editId,
      ids.documentId,
      ids.versionId,
      scenario.runId,
      JSON.stringify(anchor),
    ],
  );
  return { editId };
}

test('editor tables enforce shape, forced RLS, tenant isolation, and narrow grants', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const ids = await seedDocument(pools, scenario);
    const { editId } = await seedRows(pools, scenario, ids);

    const flags = await pools.migrator.query(
      `SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class
       WHERE relnamespace='app'::regnamespace AND relname IN
         ('document_working_drafts','document_editor_locks','document_edits')
       ORDER BY relname`,
    );
    expect(flags.rows).toEqual([
      {
        relname: 'document_editor_locks',
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: 'document_edits',
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: 'document_working_drafts',
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
    ]);
    const grants = await pools.migrator.query(
      `SELECT
         has_table_privilege('lexon_app','app.document_working_drafts','SELECT,INSERT,UPDATE,DELETE') AS drafts,
         has_table_privilege('lexon_app','app.document_editor_locks','SELECT,INSERT,UPDATE,DELETE') AS locks,
         has_table_privilege('lexon_app','app.document_edits','SELECT,INSERT,UPDATE') AS edits`,
    );
    expect(grants.rows[0]).toEqual({ drafts: true, locks: true, edits: true });

    const readCounts = async (userId: string) =>
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId },
        async (client) =>
          (
            await client.query<Record<string, string>>(
              `SELECT
                 (SELECT count(*) FROM app.document_working_drafts WHERE document_id=$1) AS drafts,
                 (SELECT count(*) FROM app.document_editor_locks WHERE document_id=$1) AS locks,
                 (SELECT count(*) FROM app.document_edits WHERE document_id=$1) AS edits`,
              [ids.documentId],
            )
          ).rows[0]!,
      );
    expect(await readCounts(scenario.users.owner)).toEqual({
      drafts: '1',
      locks: '1',
      edits: '1',
    });
    expect(await readCounts(scenario.users.viewer)).toEqual({
      drafts: '0',
      locks: '1',
      edits: '1',
    });
    expect(await readCounts(scenario.users.outsider)).toEqual({
      drafts: '0',
      locks: '0',
      edits: '0',
    });

    await expect(
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId: scenario.users.viewer },
        (client) =>
          client.query(
            `INSERT INTO app.document_editor_locks
               (org_id,document_id,holder_user_id,lease_token,expires_at)
             VALUES ($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')`,
            [
              scenario.orgId,
              ids.documentId,
              scenario.users.viewer,
              randomUUID(),
            ],
          ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_working_drafts
           (org_id,document_id,user_id,base_version_id,object_key,size_bytes,sha256)
         VALUES ($1,$2,$3,$4,'draft/duplicate',128,decode(repeat('ab',32),'hex'))`,
        [scenario.orgId, ids.documentId, scenario.users.owner, ids.versionId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_editor_locks
           (org_id,document_id,holder_user_id,lease_token,expires_at)
         VALUES ($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')`,
        [scenario.orgId, ids.documentId, scenario.users.editor, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_edits
           (org_id,id,document_id,source_version_id,run_id,revision_anchor,status)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,'unknown')`,
        [
          scenario.orgId,
          randomUUID(),
          ids.documentId,
          ids.versionId,
          scenario.runId,
          JSON.stringify(anchor),
        ],
      ),
    ).rejects.toMatchObject({ constraint: 'document_edits_status_check' });
    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_edits
           (org_id,id,document_id,source_version_id,run_id,revision_anchor,status)
         VALUES ($1,$2,$3,$4,$5,'{"v":2}'::jsonb,'pending')`,
        [
          scenario.orgId,
          randomUUID(),
          ids.documentId,
          ids.versionId,
          scenario.runId,
        ],
      ),
    ).rejects.toMatchObject({
      constraint: 'document_edits_revision_anchor_shape',
    });

    const edit = await pools.migrator.query(
      `SELECT status,revision_anchor FROM app.document_edits WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, editId],
    );
    expect(edit.rows[0]?.status).toBe('pending');
    expect(edit.rows[0]?.revision_anchor).toEqual(anchor);
  } finally {
    await pools.close();
  }
});
