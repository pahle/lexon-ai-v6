import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';

async function seedVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    documentId: string;
    versionId: string;
    projectId: string;
    userId: string;
    parentVersionId?: string;
    branchLabel?: string;
    versionNumber?: number;
  },
) {
  await pools.migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'lineage.docx',1)
     ON CONFLICT (org_id,id) DO NOTHING`,
    [input.orgId, input.documentId, input.projectId, input.userId],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,
        size_bytes,sha256,object_key,status,created_by_user_id,
        parent_version_id,branch_label)
     VALUES ($1,$2,$3,$7,'lineage.docx',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       128,decode(repeat('ab',32),'hex'),'active/x','ready',$4,$5,$6)`,
    [
      input.orgId,
      input.versionId,
      input.documentId,
      input.userId,
      input.parentVersionId ?? null,
      input.branchLabel ?? null,
      input.versionNumber ?? 1,
    ],
  );
}

test('document version lineage defaults, accepts same-org parents, and rejects invalid lineage', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const first = await createProjectScenario(pools);
    const second = await createProjectScenario(pools);
    const parentId = randomUUID();
    const childId = randomUUID();
    const parentDocumentId = randomUUID();
    await seedVersion(pools, {
      orgId: first.orgId,
      documentId: parentDocumentId,
      versionId: parentId,
      projectId: first.projectId,
      userId: first.users.owner,
    });

    const defaults = await pools.migrator.query(
      `SELECT origin,parent_version_id,branch_label
       FROM app.document_versions WHERE org_id=$1 AND id=$2`,
      [first.orgId, parentId],
    );
    expect(defaults.rows[0]).toEqual({
      origin: 'upload',
      parent_version_id: null,
      branch_label: null,
    });

    await seedVersion(pools, {
      orgId: first.orgId,
      documentId: parentDocumentId,
      versionId: childId,
      projectId: first.projectId,
      userId: first.users.owner,
      parentVersionId: parentId,
      versionNumber: 2,
      branchLabel: 'conflict branch',
    });
    const lineage = await pools.migrator.query(
      `SELECT origin,parent_version_id,branch_label
       FROM app.document_versions WHERE org_id=$1 AND id=$2`,
      [first.orgId, childId],
    );
    expect(lineage.rows[0]).toEqual({
      origin: 'upload',
      parent_version_id: parentId,
      branch_label: 'conflict branch',
    });

    const crossOrgDocumentId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'cross-org.docx',1)`,
      [second.orgId, crossOrgDocumentId, second.projectId, second.users.owner],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.document_versions
           (org_id,id,document_id,version_number,original_file_name,media_type,
            size_bytes,sha256,object_key,status,created_by_user_id,parent_version_id)
         VALUES ($1,$2,$3,1,'cross-org.docx',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
           128,decode(repeat('ab',32),'hex'),'active/y','ready',$4,$5)`,
        [
          second.orgId,
          randomUUID(),
          crossOrgDocumentId,
          second.users.owner,
          parentId,
        ],
      ),
    ).rejects.toMatchObject({ constraint: 'document_versions_parent_fk' });

    await expect(
      seedVersion(pools, {
        orgId: first.orgId,
        documentId: parentDocumentId,
        versionId: randomUUID(),
        projectId: first.projectId,
        userId: first.users.owner,
        versionNumber: 3,
        branchLabel: 'x'.repeat(241),
      }),
    ).rejects.toMatchObject({
      constraint: 'document_versions_branch_label_shape',
    });
  } finally {
    await pools.close();
  }
});
