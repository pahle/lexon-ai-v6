import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { listChatDocumentOptions } from '../../src/modules/chat/document-options.js';

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    userId: string;
    projectId?: string;
    library?: 'personal' | 'firm';
    name: string;
    status?: string;
  },
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents
      (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
       uploaded_by_user_id,display_name,version_count,current_version_id)
     VALUES ($1,$2,$3,$4,$5,$8,$6,$7,1,NULL)`,
    [
      input.orgId,
      documentId,
      input.projectId ?? null,
      input.library ?? null,
      input.library ? 'files' : null,
      input.userId,
      input.name,
      input.library ? input.userId : null,
    ],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
      (org_id,id,document_id,version_number,original_file_name,media_type,
       size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state)
     VALUES ($1,$2,$3,1,$4,'application/pdf',1024,
       decode(repeat('ab',32),'hex'),$5,$6,$7,'ind','not_needed')`,
    [
      input.orgId,
      versionId,
      documentId,
      input.name,
      `active/${versionId}`,
      input.status ?? 'ready',
      input.userId,
    ],
  );
  await pools.migrator.query(
    'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
    [input.orgId, documentId, versionId],
  );
  return { documentId, versionId };
}

test('chat document options list ready visible current versions across matters and libraries without existence leaks', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const owner = { orgId: scenario.orgId, userId: scenario.users.owner };
    const viewer = { orgId: scenario.orgId, userId: scenario.users.viewer };
    const outsider = { orgId: scenario.orgId, userId: scenario.users.outsider };
    const projectDocument = await seedDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      name: 'Perjanjian Jual Beli Tanah.pdf',
    });
    const personalDocument = await seedDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      library: 'personal',
      name: 'Personal template.pdf',
    });
    await seedDocument(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      projectId: scenario.projectId,
      name: 'Still processing.pdf',
      status: 'extracting',
    });

    const ownerOptions = await withAppTenantSession(pools.app, owner, (tx) =>
      listChatDocumentOptions(tx),
    );
    expect(ownerOptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          documentId: projectDocument.documentId,
          documentVersionId: projectDocument.versionId,
          title: 'Perjanjian Jual Beli Tanah.pdf',
          projectId: scenario.projectId,
          containerLabel: 'F6 matter',
        }),
        expect.objectContaining({
          documentId: personalDocument.documentId,
          documentVersionId: personalDocument.versionId,
          title: 'Personal template.pdf',
          projectId: null,
          containerLabel: 'Personal library',
        }),
      ]),
    );
    expect(ownerOptions.map((option) => option.title)).not.toContain(
      'Still processing.pdf',
    );

    const viewerOptions = await withAppTenantSession(pools.app, viewer, (tx) =>
      listChatDocumentOptions(tx),
    );
    expect(viewerOptions.map((option) => option.documentId)).toContain(
      projectDocument.documentId,
    );
    expect(viewerOptions.map((option) => option.documentId)).not.toContain(
      personalDocument.documentId,
    );

    const outsiderOptions = await withAppTenantSession(
      pools.app,
      outsider,
      (tx) => listChatDocumentOptions(tx),
    );
    expect(outsiderOptions).toEqual([]);
  } finally {
    await pools.close();
  }
});
