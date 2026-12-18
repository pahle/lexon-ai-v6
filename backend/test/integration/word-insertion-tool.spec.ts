import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import { requireSession } from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import {
  configureWordInsertionTool,
  wordInsertionTool,
} from '../../src/modules/chat/word-insertion-tool.js';
import { insertionTargetFingerprint } from '../../src/modules/word-addin/addin-insertion.service.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';

// F19 task 9 word_insertion tool: validation enriches args with exact
// freshness facts (document bytes hash, target fingerprint) and approval
// chrome; execution records client-execution intent only — never mutating
// server or local documents.

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const INPUT = {
  documentId: '',
  substitutions: [
    {
      find: 'within 7 days',
      replace: 'within 30 days',
      reason: 'Align the payment deadline.',
    },
  ],
  insertionIntent: {
    targetScope: 'paragraph' as const,
    summary: 'Extend the payment deadline.',
  },
};

async function seedDocument(
  fixture: Awaited<ReturnType<typeof createAiFixture>>,
  orgId: string,
  userId: string,
  encrypted: EncryptedObjectStorage,
  keys: ReturnType<typeof createOrganizationKeyProvider>,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const plaintext = makeEditorFixtureDocx();
  const objectKey = `active/${orgId}/${versionId}`;
  const projectId = randomUUID();
  await fixture.database.withTenant({ orgId, userId }, async (tx) => {
    const { client } = requireSession(tx);
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES($1,$2,$3,'Insertion matter',clock_timestamp(),clock_timestamp())`,
      [orgId, projectId, userId],
    );
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,current_version_id,version_count)
       VALUES($1,$2,$3,$4,'contract.docx',NULL,1)`,
      [orgId, documentId, projectId, userId],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES($1,$2,$3,1,'contract.docx',$4,$5,decode($6,'hex'),$7,'ready',$8)`,
      [
        orgId,
        versionId,
        documentId,
        docxMedia,
        plaintext.byteLength,
        createHash('sha256').update(plaintext).digest('hex'),
        objectKey,
        userId,
      ],
    );
    await client.query(
      `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
      [orgId, documentId, versionId],
    );
    const dek = await keys.getOrCreateDek(tx, orgId);
    await encrypted.writeActive({
      key: objectKey,
      orgId,
      objectId: versionId,
      plaintextLength: plaintext.byteLength,
      plaintext,
      dekId: dek.dekId,
      dek: dek.dek,
    });
  });
  return { documentId, plaintext };
}

test('validateProposal enriches args with exact freshness facts and approval chrome', async ({
  services,
}) => {
  const fixture = await createAiFixture(services);
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  try {
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test-v1',
      resolveKek: () => Buffer.alloc(32, 9),
    });
    const encrypted = new EncryptedObjectStorage(storage);
    configureWordInsertionTool({ storage, encrypted, keys });
    const run = await fixture.start(0);
    const seeded = await seedDocument(
      fixture,
      run.orgId,
      run.initiatingUserId,
      encrypted,
      keys,
    );
    await fixture.database.withTenant(
      { orgId: run.orgId, userId: run.initiatingUserId },
      async (tx) => {
        const result = await wordInsertionTool.validateProposal!(
          { ...INPUT, documentId: seeded.documentId },
          {
            actor: {
              userId: run.initiatingUserId,
              orgId: run.orgId,
            } as never,
            runId: run.id,
            tenant: tx,
          },
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const enriched = result.enrichedArgs as Record<string, unknown>;
        expect(enriched['documentSha256']).toBe(
          createHash('sha256').update(seeded.plaintext).digest('hex'),
        );
        expect(enriched['targetFingerprint']).toBe(
          insertionTargetFingerprint(INPUT.substitutions),
        );
        expect(enriched['documentDisplayName']).toBe('contract.docx');
        // Original model input is preserved inside the enrichment.
        expect(enriched['substitutions']).toEqual(INPUT.substitutions);
        expect(enriched['insertionIntent']).toEqual(INPUT.insertionIntent);
      },
    );
  } finally {
    await fixture.close();
  }
});

test('validateProposal refuses missing and inaccessible documents uniformly', async ({
  services,
}) => {
  const fixture = await createAiFixture(services);
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  try {
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test-v1',
      resolveKek: () => Buffer.alloc(32, 9),
    });
    configureWordInsertionTool({
      storage,
      encrypted: new EncryptedObjectStorage(storage),
      keys,
    });
    const run = await fixture.start(0);
    await fixture.database.withTenant(
      { orgId: run.orgId, userId: run.initiatingUserId },
      async (tx) => {
        for (const input of [
          { ...INPUT, documentId: randomUUID() },
          { ...INPUT, documentId: 'not-a-document' },
        ]) {
          const result = await wordInsertionTool.validateProposal!(input, {
            actor: {
              userId: run.initiatingUserId,
              orgId: run.orgId,
            } as never,
            runId: run.id,
            tenant: tx,
          });
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.refusal).toBe('document_unavailable');
        }
      },
    );
  } finally {
    await fixture.close();
  }
});

test('execution records client-execution intent only and strips enriched facts', async () => {
  const enrichedInput = {
    ...INPUT,
    documentId: randomUUID(),
    documentSha256: createHash('sha256').update('x').digest('hex'),
    targetFingerprint: createHash('sha256').update('y').digest('hex'),
    documentDisplayName: 'contract.docx',
  };
  const result = await wordInsertionTool.execute(enrichedInput, {} as never);
  expect(result).toEqual({
    recorded: 'client_execution_intent',
    documentId: enrichedInput.documentId,
    substitutionCount: 1,
  });
  // Strict-schema safety: unenriched input also executes.
  const plain = await wordInsertionTool.execute(
    { ...INPUT, documentId: randomUUID() },
    {} as never,
  );
  expect((plain as { recorded: string }).recorded).toBe(
    'client_execution_intent',
  );
});
