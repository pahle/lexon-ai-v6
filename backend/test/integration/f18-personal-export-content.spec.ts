import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { unzipSync } from 'fflate';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { PersonalExportService } from '../../src/modules/lifecycle/personal-export.service.js';

async function seedDocumentVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    projectId: string;
    uploaderId: string;
    documentId: string;
    versionId: string;
    fileName: string;
    objectKey: string;
    bytes: string;
  },
) {
  await pools.migrator.query(
    `INSERT INTO app.documents (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,$5,1)`,
    [
      input.orgId,
      input.documentId,
      input.projectId,
      input.uploaderId,
      input.fileName,
    ],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,$4,'application/pdf',$5,decode($6,'hex'),$7,'ready',$8)`,
    [
      input.orgId,
      input.versionId,
      input.documentId,
      input.fileName,
      Buffer.byteLength(input.bytes),
      createHash('sha256').update(input.bytes).digest('hex'),
      input.objectKey,
      input.uploaderId,
    ],
  );
}

test('archive contains owned chats, original documents, memory, workflows, and quick actions without foreign-org content', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const activeDocumentId = randomUUID();
    const activeVersionId = randomUUID();
    const editorDocumentId = randomUUID();
    const activeBytes = 'personal original bytes';
    await seedDocumentVersion(pools, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      uploaderId: scenario.users.owner,
      documentId: activeDocumentId,
      versionId: activeVersionId,
      fileName: 'personal evidence.pdf',
      objectKey: 'objects/active-original.pdf',
      bytes: activeBytes,
    });
    await seedDocumentVersion(pools, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      uploaderId: scenario.users.editor,
      documentId: editorDocumentId,
      versionId: randomUUID(),
      fileName: 'editor-owned.pdf',
      objectKey: 'objects/editor-original.pdf',
      bytes: 'editor bytes',
    });
    const memoryId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.memory_items(org_id,id,scope,user_id,content,source,created_by,updated_by)
       VALUES($1,$2,'user',$3,'remember this personal fact','manual',$3,$3)`,
      [scenario.orgId, memoryId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.memory_items
        (org_id,id,scope,user_id,project_id,content,source,created_by,updated_by,created_at,updated_at)
       SELECT $1,gen_random_uuid(),'user',$2,NULL,'batched-memory-'||n,'manual',$2,$2,clock_timestamp(),clock_timestamp()
       FROM generate_series(1,101) n`,
      [scenario.orgId, scenario.users.owner],
    );
    const workflowId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.workflows(org_id,id,scope,visibility,created_by,slug,title,instructions)
       VALUES($1,$2,'personal','private',$3,'personal-workflow','Personal workflow','do the personal thing')`,
      [scenario.orgId, workflowId, scenario.users.owner],
    );
    const quickActionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.quick_actions(org_id,user_id,id,workflow_id,name,prompt,sort_order)
       VALUES($1,$2,$3,$4,'My quick action','quick prompt',1)`,
      [scenario.orgId, scenario.users.owner, quickActionId, workflowId],
    );
    const foreignOrgId = randomUUID();
    const foreignProjectId = randomUUID();
    const foreignChatId = randomUUID();
    const foreignDocumentId = randomUUID();
    const foreignOwnerId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES($1::uuid,'Foreign owner',concat($1::text,'@example.test'),true,clock_timestamp(),clock_timestamp(),true,false)`,
      [foreignOwnerId],
    );
    const foreignClient = await pools.migrator.connect();
    try {
      await foreignClient.query('BEGIN');
      await foreignClient.query(
        `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
         VALUES($1,'Foreign org',concat('foreign-',gen_random_uuid()),clock_timestamp(),'team','active')`,
        [foreignOrgId],
      );
      await foreignClient.query(
        `INSERT INTO auth.member(organization_id,user_id,role,created_at)
         VALUES($1,$2,'owner',clock_timestamp()),($1,$3,'member',clock_timestamp())`,
        [foreignOrgId, foreignOwnerId, scenario.users.owner],
      );
      await foreignClient.query('COMMIT');
    } catch (error) {
      await foreignClient.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      foreignClient.release();
    }
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES($1,$2,$3,'Foreign matter','F-1','litigation')`,
      [foreignProjectId, foreignOrgId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.chats(id,org_id,owner_user_id,title,project_id)
       VALUES($1,$2,$3,'foreign chat',$4)`,
      [foreignChatId, foreignOrgId, scenario.users.owner, foreignProjectId],
    );
    await seedDocumentVersion(pools, {
      orgId: foreignOrgId,
      projectId: foreignProjectId,
      uploaderId: scenario.users.owner,
      documentId: foreignDocumentId,
      versionId: randomUUID(),
      fileName: 'foreign.pdf',
      objectKey: 'objects/foreign-original.pdf',
      bytes: 'foreign bytes',
    });
    await pools.migrator.query(
      `DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2`,
      [foreignOrgId, scenario.users.owner],
    );

    const writtenArchives: Uint8Array[] = [];
    const service = new PersonalExportService(
      database,
      {
        writeActive: async (input: {
          key: string;
          plaintext: AsyncIterable<Uint8Array> | Uint8Array;
        }) => {
          const chunks: Uint8Array[] = [];
          if (input.plaintext instanceof Uint8Array) {
            chunks.push(input.plaintext);
          } else {
            for await (const chunk of input.plaintext) chunks.push(chunk);
          }
          const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
          const bytes = new Uint8Array(length);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          writtenArchives.push(bytes);
        },
        readActive: async (input: { key: string }) => {
          if (input.key === 'objects/active-original.pdf')
            return new TextEncoder().encode(activeBytes);
          throw new Error(`unexpected read ${input.key}`);
        },
      } as never,
      {
        getOrCreateDek: async () => ({
          dekId: randomUUID(),
          dek: new Uint8Array(32),
        }),
      } as never,
      { delete: async () => undefined } as never,
    );
    const actor = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner' as const,
    };
    const requested = await service.request(actor);
    await service.processNext(new Date('2026-12-19T12:00:00.000Z'));
    expect(writtenArchives).toHaveLength(1);
    const archive = unzipSync(writtenArchives[0]!);
    const text = (path: string) =>
      new TextDecoder().decode(archive[path] ?? new Uint8Array());
    const conversationIndex = JSON.parse(text('conversations/index.json')) as {
      chats: { chatId: string }[];
    };
    expect(conversationIndex.chats.map((chat) => chat.chatId).sort()).toEqual(
      [scenario.projectChatId, scenario.standaloneChatId].sort(),
    );
    const conversation = JSON.parse(
      text(`conversations/${scenario.orgId}/${scenario.projectChatId}.json`),
    ) as { messages: { role: string; text: string | null }[] };
    expect(conversation.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'user', text: 'seed question' }),
        expect.objectContaining({ role: 'assistant', text: 'done' }),
      ]),
    );
    expect(
      new TextDecoder().decode(
        archive[
          `documents/${scenario.orgId}/${activeDocumentId}/${activeVersionId}-personal evidence.pdf`
        ] ?? new Uint8Array(),
      ),
    ).toBe(activeBytes);
    const personalMemory = JSON.parse(text('memory/personal.json')) as {
      items: { content?: string }[];
    };
    expect(
      personalMemory.items.some(
        (item) => item.content === 'remember this personal fact',
      ),
    ).toBe(true);
    expect(personalMemory.items.length).toBeGreaterThanOrEqual(101);
    expect(text('workflows/personal.json')).toContain('Personal workflow');
    expect(text('quick-actions/personal.json')).toContain('My quick action');
    const allText = Object.keys(archive)
      .filter((path) => path.endsWith('.json') || path.endsWith('.txt'))
      .map((path) => text(path))
      .join('\n');
    expect(allText).not.toContain(scenario.editorChatId);
    expect(allText).not.toContain('foreign chat');
    expect(allText).not.toContain(foreignDocumentId);
    expect(allText).not.toContain('editor-owned.pdf');
    expect(requested.id).toMatch(/^[0-9a-f-]{36}$/i);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
