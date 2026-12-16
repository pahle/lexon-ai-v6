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
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import {
  configureEditDocumentTool,
  editDocumentTool,
} from '../../src/modules/chat/edit-document-tool.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('approved edit_document execution writes an attributed immutable ai_edit version and pending decision', async ({
  services,
}) => {
  const fixture = await createAiFixture(services);
  const editor = new EigenpalEditorPort({
    size: 1,
    queueLimit: 2,
    timeoutMs: 10000,
  });
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  try {
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test-v1',
      resolveKek: () => Buffer.alloc(32, 9),
    });
    const encrypted = new EncryptedObjectStorage(storage);
    configureEditDocumentTool({ storage, encrypted, keys, editor });
    const run = await fixture.start(0);
    const orgId = run.orgId;
    const userId = run.initiatingUserId;
    const projectId = randomUUID();
    const documentId = randomUUID();
    const sourceVersionId = randomUUID();
    const plaintext = makeEditorFixtureDocx();
    const objectKey = `active/${orgId}/${sourceVersionId}`;

    await fixture.database.withTenant({ orgId, userId }, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
         VALUES($1,$2,$3,'Editor matter',clock_timestamp(),clock_timestamp())`,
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
          sourceVersionId,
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
        [orgId, documentId, sourceVersionId],
      );
      const dek = await keys.getOrCreateDek(tx, orgId);
      await encrypted.writeActive({
        key: objectKey,
        orgId,
        objectId: sourceVersionId,
        plaintextLength: plaintext.byteLength,
        plaintext,
        dekId: dek.dekId,
        dek: dek.dek,
      });
    });

    const validation = await fixture.database.withTenant(
      { orgId, userId },
      (tx) =>
        editDocumentTool.validateProposal!(
          {
            documentId,
            versionId: sourceVersionId,
            substitutions: [
              {
                find: 'within 7 days',
                replace: 'within 30 days',
                reason: 'Align the payment deadline.',
              },
            ],
          },
          {
            actor: { userId } as never,
            runId: run.id,
            tenant: tx,
          },
        ),
    );
    expect(validation).toEqual({
      ok: true,
      enrichedArgs: {
        documentId,
        versionId: sourceVersionId,
        substitutions: [
          {
            find: 'within 7 days',
            replace: 'within 30 days',
            reason: 'Align the payment deadline.',
          },
        ],
        display: {
          documentName: 'contract.docx',
          targetVersionLabel: 'v1 · current when proposed',
        },
      },
    });

    const executeEdit = (substitutions: unknown, versionId = sourceVersionId) =>
      fixture.database.withTenant({ orgId, userId }, (tx) =>
        editDocumentTool.execute(
          { documentId, versionId, substitutions },
          {
            runId: run.id,
            tenant: tx,
            actor: { userId } as never,
            operationId: randomUUID(),
            signal: new AbortController().signal,
          },
        ),
      );
    await expect(
      executeEdit(
        [
          {
            find: 'within 7 days',
            replace: 'within 30 days',
            reason: 'Align the payment deadline.',
          },
        ],
        randomUUID(),
      ),
    ).rejects.toThrow('editor_stale');
    await expect(
      executeEdit([
        {
          find: 'i',
          replace: 'their',
          reason: 'Ambiguous mutation must fail closed.',
        },
      ]),
    ).rejects.toThrow('editor_anchor_ambiguous');
    const holdId = randomUUID();
    await fixture.database.withTenant({ orgId, userId }, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES($1,$2,'document',$3,$4)`,
        [orgId, holdId, documentId, userId],
      );
    });
    await expect(
      executeEdit([
        {
          find: 'within 7 days',
          replace: 'within 30 days',
          reason: 'Align the payment deadline.',
        },
      ]),
    ).rejects.toThrow('editor_legal_hold');
    await fixture.database.withTenant({ orgId, userId }, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `UPDATE app.legal_holds SET lifted_at=clock_timestamp(),lifted_by_user_id=$4
         WHERE org_id=$1 AND id=$2 AND resource_id=$3`,
        [orgId, holdId, documentId, userId],
      );
      const zero = await client.query(
        `SELECT
          (SELECT count(*)::int FROM app.document_edits WHERE org_id=$1 AND document_id=$2) AS edits,
          (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2 AND origin='ai_edit') AS versions`,
        [orgId, documentId],
      );
      expect(zero.rows[0]).toEqual({ edits: 0, versions: 0 });
    });

    const result = await fixture.database.withTenant({ orgId, userId }, (tx) =>
      editDocumentTool.execute(
        {
          documentId,
          versionId: sourceVersionId,
          substitutions: [
            {
              find: 'within 7 days',
              replace: 'within 30 days',
              reason: 'Align the payment deadline.',
            },
          ],
          display: {
            documentName: 'contract.docx',
            targetVersionLabel: 'v1 · current when proposed',
          },
        },
        {
          runId: run.id,
          tenant: tx,
          actor: { userId } as never,
          operationId: randomUUID(),
          signal: new AbortController().signal,
        },
      ),
    );
    expect(result).toMatchObject({
      status: 'pending_decision',
      documentId,
      documentName: 'contract.docx',
      projectId,
      sourceVersionId,
      resultVersionId: expect.any(String),
      revisionCount: 2,
      reasonSummary: 'Align the payment deadline.',
      runId: run.id,
      createdAt: expect.any(String),
    });
    expect(
      (result as { revisionAnchor?: { revisions?: unknown[] } }).revisionAnchor
        ?.revisions,
    ).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain('within 7 days');
    expect(JSON.stringify(result)).not.toContain('within 30 days');
    const editId = (result as { editId: string }).editId;
    const resultVersionId = (result as { resultVersionId: string })
      .resultVersionId;

    const rows = await fixture.database.withTenant(
      { orgId, userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const edit = await client.query(
          `SELECT status,source_version_id::text,result_version_id::text,revision_anchor::text,reason_summary
         FROM app.document_edits WHERE org_id=$1 AND id=$2`,
          [orgId, editId],
        );
        const version = await client.query(
          `SELECT origin,parent_version_id::text,status,editor_quarantine_object_key
         FROM app.document_versions WHERE org_id=$1 AND id=$2`,
          [orgId, resultVersionId],
        );
        const audit = await client.query(
          `SELECT metadata::text AS metadata FROM ops.audit_events
         WHERE org_id=$1 AND type='document.ai_edit.applied.v1'
           AND metadata->>'editId'=$2`,
          [orgId, editId],
        );
        const outbox = await client.query(
          `SELECT 1 FROM ops.outbox WHERE org_id=$1 AND type='document.process.v1'
           AND payload->>'documentVersionId'=$2`,
          [orgId, resultVersionId],
        );
        return {
          edit: edit.rows[0],
          version: version.rows[0],
          audit: audit.rows[0],
          outbox: outbox.rows,
        };
      },
    );
    expect(rows.edit).toMatchObject({
      status: 'pending',
      source_version_id: sourceVersionId,
      result_version_id: resultVersionId,
      reason_summary: 'Align the payment deadline.',
    });
    const anchor = JSON.parse(rows.edit.revision_anchor) as {
      revisions: Array<{ author: string }>;
    };
    expect(anchor.revisions).toHaveLength(2);
    expect(anchor.revisions[0]!.author).toBe(
      'Lexon AI (on behalf of AI fixture 0)',
    );
    expect(rows.version).toMatchObject({
      origin: 'ai_edit',
      parent_version_id: sourceVersionId,
      status: 'uploaded',
    });
    expect(rows.version.editor_quarantine_object_key).toMatch(/^quarantine\//u);
    expect(rows.outbox).toHaveLength(1);
    const quarantinePlaintext = await fixture.database.withTenant(
      { orgId, userId },
      async (tx) => {
        const dek = await keys.getOrCreateDek(tx, orgId);
        return encrypted.readActive({
          key: rows.version.editor_quarantine_object_key,
          orgId,
          objectId: resultVersionId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      },
    );
    const ooxmlRevisions = await editor.listChanges({
      bytes: quarantinePlaintext,
    });
    expect(ooxmlRevisions).toHaveLength(1);
    const ooxmlAuthors = ooxmlRevisions.flatMap((revision) =>
      revision.revisionAnchor.revisions.map((anchor) => anchor.author),
    );
    expect(ooxmlAuthors).toEqual([
      'Lexon AI (on behalf of AI fixture 0)',
      'Lexon AI (on behalf of AI fixture 0)',
    ]);
    expect(rows.audit.metadata).not.toContain('within 7 days');
    expect(rows.audit.metadata).not.toContain('within 30 days');

    const processor = new DocumentProcessor({
      database: fixture.database,
      storage,
      encrypted,
      scanPort: {
        probe: async () => 'up' as const,
        scan: async (stream) => {
          for await (const chunk of stream) void chunk;
          return 'clean' as const;
        },
      },
      keys,
    });
    const processed = await processor.execute({
      outboxId: randomUUID(),
      type: 'document.process.v1',
      ctx: { orgId, userId },
      payload: { documentVersionId: resultVersionId },
    });
    expect(processed).toBe('complete');
    const processedRow = await fixture.database.withTenant(
      { orgId, userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const row = await client.query(
          `SELECT status,reason_code,object_key,editor_quarantine_object_key
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
          [orgId, resultVersionId],
        );
        return row.rows[0];
      },
    );
    expect(processedRow).toMatchObject({
      status: 'ready',
      editor_quarantine_object_key: null,
    });
    expect(processedRow.object_key).toBeTruthy();
    expect(
      await storage.head(rows.version.editor_quarantine_object_key),
    ).toBeNull();

    await expect(
      executeEdit([
        {
          find: 'payment',
          replace: 'fee',
          reason: 'A second proposal must not bypass serialization.',
        },
      ]),
    ).rejects.toThrow('editor_stale');
  } finally {
    await editor.close();
    await storage.close();
  }
});
