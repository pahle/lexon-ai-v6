import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

interface SeedDocumentInput {
  orgId: string;
  uploaderUserId: string;
  projectId?: string | null;
  libraryScope?: 'personal' | 'firm' | null;
  libraryOwnerUserId?: string | null;
  displayName?: string;
  status?: string;
  versionCount?: number;
  currentVersionNumber?: number | null;
  chunks?: readonly string[];
}

async function seedDocument(
  migrator: Queryable,
  input: SeedDocumentInput,
): Promise<{
  documentId: string;
  versionIds: string[];
  currentVersionId: string | null;
}> {
  const documentId = randomUUID();
  const versionCount = input.versionCount ?? 1;
  const versionIds = Array.from({ length: versionCount }, () => randomUUID());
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
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      input.orgId,
      documentId,
      projectId,
      libraryScope,
      libraryKind,
      libraryOwnerUserId,
      input.uploaderUserId,
      input.displayName ?? 'read-tool.pdf',
      versionCount,
    ],
  );
  for (const [index, versionId] of versionIds.entries()) {
    const versionNumber = index + 1;
    const status =
      input.currentVersionNumber === null
        ? 'extracting'
        : versionNumber === versionCount
          ? (input.status ?? 'ready')
          : 'ready';
    await migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,language,ocr_state,page_count)
       VALUES ($1,$2,$3,$4,$5,'application/pdf',1024,
         decode(repeat('ab',32),'hex'),$6,$7,$8,'ind','not_needed',3)`,
      [
        input.orgId,
        versionId,
        documentId,
        versionNumber,
        input.displayName ?? 'read-tool.pdf',
        status === 'ready' ? `active/${versionId}` : null,
        status,
        input.uploaderUserId,
      ],
    );
    if (index === versionCount - 1) {
      for (const [chunkIndex, text] of (input.chunks ?? []).entries())
        await migrator.query(
          `INSERT INTO app.document_chunks
             (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
           VALUES ($1,$2,$3,$4,'lexon_indonesian',
             to_tsvector('app.lexon_indonesian',$4),$5::jsonb,$6,false)`,
          [
            input.orgId,
            versionId,
            chunkIndex,
            text,
            JSON.stringify({
              pageStart: chunkIndex + 1,
              pageEnd: chunkIndex + 1,
            }),
            chunkIndex + 1,
          ],
        );
    }
  }
  const currentVersionNumber =
    input.currentVersionNumber === undefined
      ? versionCount
      : input.currentVersionNumber;
  const currentVersionId =
    currentVersionNumber === null ? null : versionIds[currentVersionNumber - 1]!;
  if (currentVersionId)
    await migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [input.orgId, documentId, currentVersionId],
    );
  return { documentId, versionIds, currentVersionId };
}

async function listSql(
  pools: ReturnType<typeof createPlatformPools>,
  actor: { orgId: string; userId: string },
  matterId: string | null,
  attachedVersionIds: readonly string[] = [],
  documentIds: readonly string[] | null = null,
) {
  return withAppTenant(pools.app, actor, async (client) => {
    const result = await client.query<{ result: unknown }>(
      'SELECT ops.document_tool_list($1,$2,$3) AS result',
      [matterId, attachedVersionIds, documentIds],
    );
    return result.rows[0]!.result as Array<Record<string, unknown>>;
  });
}

test('document read list returns only current versions in the authoritative matter scope', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const current = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: scenario.projectId,
      displayName: 'current.pdf',
      versionCount: 2,
      chunks: ['isi versi dua'],
    });
    const otherMatter = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Other matter','F6-002','litigation')`,
      [otherMatter, scenario.orgId, scenario.users.owner],
    );
    await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      projectId: otherMatter,
      displayName: 'cross-matter.pdf',
    });

    const rows = await listSql(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      scenario.projectId,
    );
    const row = rows.find((candidate) => candidate.documentId === current.documentId);
    expect(row).toMatchObject({
      documentId: current.documentId,
      currentDocumentVersionId: current.versionIds[1],
      versionNumber: 2,
      displayName: 'current.pdf',
      container: { kind: 'matter', matterId: scenario.projectId },
      readiness: 'ready',
    });
    expect(rows.map((candidate) => candidate.documentId)).not.toContainEqual(
      expect.stringMatching(/cross/),
    );
    expect(rows).toHaveLength(1);
  } finally {
    await pools.close();
  }
});

test('document read list hides personal-library and unauthorized rows without existence leakage', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const colleaguePersonal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.owner,
      libraryScope: 'personal',
      displayName: 'colleague-personal.pdf',
    });
    const ownPersonal = await seedDocument(pools.migrator, {
      orgId: scenario.orgId,
      uploaderUserId: scenario.users.viewer,
      libraryScope: 'personal',
      displayName: 'own-personal.pdf',
    });
    const rows = await listSql(
      pools,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      null,
      [colleaguePersonal.currentVersionId!, ownPersonal.currentVersionId!],
    );
    expect(rows.map((row) => row.documentId)).toEqual([ownPersonal.documentId]);
    expect(rows[0]).toMatchObject({
      container: {
        kind: 'personal_library',
        ownerUserId: scenario.users.viewer,
      },
    });
  } finally {
    await pools.close();
  }
});
