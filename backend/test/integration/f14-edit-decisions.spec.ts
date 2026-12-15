import { randomUUID, createHash } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { makeEditorFixtureDocx } from '../helpers/f14-docx-fixture.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { EigenpalEditorPort } from '../../src/modules/editor/editor-port.js';
import type { EditorRevisionAnchor } from '@lexon/contracts';

const password = 'Editor-api-42!';
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-f14decisions-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  const headers = (cookies: Headers) => {
    const result = new Headers(cookies);
    result.set('content-type', 'application/json');
    result.set('origin', 'http://localhost:3000');
    return result;
  };
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  const [owner, editor, viewer, outsider, crossTenant] = await Promise.all([
    signIn('owner'),
    signIn('editor'),
    signIn('viewer'),
    signIn('outsider'),
    signIn('cross tenant'),
  ]);
  const team = await organizations.seedTeam([
    owner.userId,
    editor.userId,
    viewer.userId,
    outsider.userId,
  ]);
  const otherTeam = await organizations.seedTeam([crossTenant.userId]);
  for (const user of [owner, editor, viewer, outsider])
    await activate(user, team.id);
  await activate(crossTenant, otherTeam.id);
  const projectResponse = await fetch(`${origin}/api/projects`, {
    method: 'POST',
    headers: headers(owner.cookieHeaders),
    body: JSON.stringify({ name: 'Editor decision matter' }),
  });
  const project = (await projectResponse.json()) as { id: string };
  for (const [user, role] of [
    [editor, 'editor'],
    [viewer, 'viewer'],
  ] as const)
    await fetch(`${origin}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: headers(owner.cookieHeaders),
      body: JSON.stringify({ userId: user.userId, role }),
    });
  return {
    app,
    origin,
    owner,
    editor,
    viewer,
    outsider,
    crossTenant,
    orgId: team.id,
    projectId: project.id,
    headers,
    env,
  };
}

interface SeedInput {
  api: Awaited<ReturnType<typeof boot>>;
  services: Parameters<typeof createAuthEnvironment>[0];
  editor: EigenpalEditorPort;
  storage: S3Storage;
  encrypted: EncryptedObjectStorage;
  library?: boolean;
}

async function seedPendingEdit(input: SeedInput) {
  const { api, services, editor } = input;
  const sourceVersionId = randomUUID();
  const aiVersionId = randomUUID();
  const documentId = randomUUID();
  const editId = randomUUID();
  const runId = randomUUID();
  const sourceBytes = makeEditorFixtureDocx();
  const applied = await editor.applySuggestions({
    bytes: sourceBytes,
    author: 'Lexon AI (on behalf of Decision Owner)',
    substitutions: [
      {
        find: 'within 7 days',
        replace: 'within 30 days',
        reason: 'Align the payment deadline.',
      },
    ],
  });
  expect(applied.revisionAnchor.revisions.length).toBeGreaterThan(1);
  const sourceKey = `active/${api.orgId}/${sourceVersionId}`;
  const aiKey = `active/${api.orgId}/${aiVersionId}`;
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at)
       VALUES ($1,$2,$3,'test-profile',1,'{}','synthetic/test','edit decision seed','completed',1000,1000,'done',clock_timestamp())`,
      [runId, api.orgId, api.owner.userId],
    );
    if (input.library)
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,current_version_id,version_count)
         VALUES($1,$2,NULL,'personal','files',$3,$3,'contract.docx',NULL,2)`,
        [api.orgId, documentId, api.owner.userId],
      );
    else
      await pools.migrator.query(
        `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,current_version_id,version_count)
         VALUES($1,$2,$3,$4,'contract.docx',NULL,2)`,
        [api.orgId, documentId, api.projectId, api.owner.userId],
      );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES($1,$2,$3,1,'contract.docx',$4,$5,decode($6,'hex'),$7,'ready',$8)`,
      [
        api.orgId,
        sourceVersionId,
        documentId,
        docxMedia,
        sourceBytes.byteLength,
        createHash('sha256').update(sourceBytes).digest('hex'),
        sourceKey,
        api.owner.userId,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,object_key,status,created_by_user_id,origin,parent_version_id)
       VALUES($1,$2,$3,2,'contract.docx',$4,$5,decode($6,'hex'),$7,'ready',$8,'ai_edit',$9)`,
      [
        api.orgId,
        aiVersionId,
        documentId,
        docxMedia,
        applied.bytes.byteLength,
        createHash('sha256').update(applied.bytes).digest('hex'),
        aiKey,
        api.owner.userId,
        sourceVersionId,
      ],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2`,
      [api.orgId, documentId, aiVersionId],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_edits(
         org_id,id,document_id,source_version_id,result_version_id,run_id,
         revision_anchor,status,reason_summary)
       VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'pending','Align the payment deadline.')`,
      [
        api.orgId,
        editId,
        documentId,
        sourceVersionId,
        aiVersionId,
        runId,
        JSON.stringify(applied.revisionAnchor),
      ],
    );
  } finally {
    await pools.close();
  }
  const objectDb = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 5000,
  });
  try {
    const kekBase64 =
      (api.env as Record<string, string | undefined>).DOCUMENT_OBJECT_KEK ??
      Buffer.alloc(32, 9).toString('base64');
    const keys = createOrganizationKeyProvider({
      activeKekKid:
        (api.env as Record<string, string | undefined>)
          .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
      resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
    });
    await objectDb.withTenant(
      { orgId: api.orgId, userId: api.owner.userId },
      async (tx) => {
        const dek = await keys.getOrCreateDek(tx, api.orgId);
        for (const [key, objectId, plaintext] of [
          [sourceKey, sourceVersionId, sourceBytes],
          [aiKey, aiVersionId, applied.bytes],
        ] as const) {
          await input.encrypted.writeActive({
            key,
            orgId: api.orgId,
            objectId,
            plaintextLength: plaintext.byteLength,
            plaintext,
            dekId: dek.dekId,
            dek: dek.dek,
          });
        }
      },
    );
  } finally {
    await objectDb.close();
  }
  return {
    documentId,
    editId,
    runId,
    sourceVersionId,
    aiVersionId,
    revisionAnchor: applied.revisionAnchor,
  };
}

async function writeEncryptedObject(input: {
  api: Awaited<ReturnType<typeof boot>>;
  services: Parameters<typeof createAuthEnvironment>[0];
  encrypted: EncryptedObjectStorage;
  key: string;
  objectId: string;
  plaintext: Uint8Array;
}) {
  const objectDb = new TenantDatabase({
    appUrl: input.services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 5000,
  });
  try {
    const kekBase64 =
      (input.api.env as Record<string, string | undefined>)
        .DOCUMENT_OBJECT_KEK ?? Buffer.alloc(32, 9).toString('base64');
    const keys = createOrganizationKeyProvider({
      activeKekKid:
        (input.api.env as Record<string, string | undefined>)
          .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
      resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
    });
    await objectDb.withTenant(
      { orgId: input.api.orgId, userId: input.api.owner.userId },
      async (tx) => {
        const dek = await keys.getOrCreateDek(tx, input.api.orgId);
        await input.encrypted.writeActive({
          key: input.key,
          orgId: input.api.orgId,
          objectId: input.objectId,
          plaintextLength: input.plaintext.byteLength,
          plaintext: input.plaintext,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      },
    );
  } finally {
    await objectDb.close();
  }
}

function documentXml(bytes: Uint8Array) {
  return strFromU8(unzipSync(bytes)['word/document.xml']!);
}

async function readEncryptedObject(input: {
  api: Awaited<ReturnType<typeof boot>>;
  services: Parameters<typeof createAuthEnvironment>[0];
  encrypted: EncryptedObjectStorage;
  key: string;
  objectId: string;
}) {
  const objectDb = new TenantDatabase({
    appUrl: input.services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 5000,
  });
  try {
    const kekBase64 =
      (input.api.env as Record<string, string | undefined>)
        .DOCUMENT_OBJECT_KEK ?? Buffer.alloc(32, 9).toString('base64');
    const keys = createOrganizationKeyProvider({
      activeKekKid:
        (input.api.env as Record<string, string | undefined>)
          .DOCUMENT_OBJECT_KEK_KID ?? 'test-v1',
      resolveKek: () => new Uint8Array(Buffer.from(kekBase64, 'base64')),
    });
    return await objectDb.withTenant(
      { orgId: input.api.orgId, userId: input.api.owner.userId },
      async (tx) => {
        const dek = await keys.getOrCreateDek(tx, input.api.orgId);
        return input.encrypted.readActive({
          key: input.key,
          orgId: input.api.orgId,
          objectId: input.objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      },
    );
  } finally {
    await objectDb.close();
  }
}

test('accept and reject decisions atomically resolve the complete anchor and persist actor state', async ({
  services,
}) => {
  const api = await boot(services);
  const editor = new EigenpalEditorPort({
    size: 1,
    queueLimit: 4,
    timeoutMs: 10000,
  });
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const encrypted = new EncryptedObjectStorage(storage);
  try {
    const acceptedSeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const rejectedSeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const decide = async (
      user: { cookieHeaders: Headers },
      seed: { documentId: string; editId: string },
      decision: 'accept' | 'reject',
    ) =>
      fetch(
        `${api.origin}/api/projects/${api.projectId}/documents/${seed.documentId}/editor/edits/${seed.editId}/decision`,
        {
          method: 'POST',
          headers: api.headers(user.cookieHeaders),
          body: JSON.stringify({ decision }),
        },
      );

    const list = async (user: { cookieHeaders: Headers }, documentId: string) =>
      fetch(
        `${api.origin}/api/projects/${api.projectId}/documents/${documentId}/editor/edits`,
        { headers: api.headers(user.cookieHeaders) },
      );
    const pendingList = await list(api.viewer, acceptedSeed.documentId);
    expect(pendingList.status).toBe(200);
    const pendingBody = (await pendingList.json()) as {
      edits: Array<Record<string, unknown>>;
    };
    expect(Object.keys(pendingBody).sort()).toEqual(['edits']);
    expect(pendingBody.edits).toHaveLength(1);
    expect(Object.keys(pendingBody.edits[0]!).sort()).toEqual([
      'createdAt',
      'decidedAt',
      'decidedByUserId',
      'editId',
      'reasonSummary',
      'resultVersionId',
      'revisionAnchor',
      'runId',
      'sourceVersionId',
      'status',
    ]);
    expect(pendingBody.edits[0]).toMatchObject({
      editId: acceptedSeed.editId,
      status: 'pending',
      reasonSummary: 'Align the payment deadline.',
      sourceVersionId: acceptedSeed.sourceVersionId,
      resultVersionId: acceptedSeed.aiVersionId,
      runId: acceptedSeed.runId,
      decidedByUserId: null,
      decidedAt: null,
      revisionAnchor: acceptedSeed.revisionAnchor,
    });
    expect(typeof pendingBody.edits[0]!.createdAt).toBe('string');
    const outsiderList = await list(api.outsider, acceptedSeed.documentId);
    expect(outsiderList.status).toBe(404);

    const viewerDenied = await decide(api.viewer, acceptedSeed, 'accept');
    expect(viewerDenied.status).toBe(403);
    const outsiderDenied = await decide(api.outsider, acceptedSeed, 'accept');
    expect(outsiderDenied.status).toBe(404);
    const crossTenantDenied = await decide(
      api.crossTenant,
      acceptedSeed,
      'accept',
    );
    expect(crossTenantDenied.status).toBe(404);

    const [accepted, initialConcurrent] = await Promise.all([
      decide(api.owner, acceptedSeed, 'accept'),
      decide(api.owner, acceptedSeed, 'accept'),
    ]);
    expect(accepted.status).toBe(200);
    expect(initialConcurrent.status).toBe(200);
    const acceptedBody = (await accepted.json()) as Record<string, unknown>;
    expect(await initialConcurrent.json()).toEqual(acceptedBody);
    expect(Object.keys(acceptedBody).sort()).toEqual([
      'decidedAt',
      'decision',
      'editId',
      'revisionAnchor',
      'status',
    ]);
    expect(acceptedBody).toMatchObject({
      editId: acceptedSeed.editId,
      status: 'accepted',
      decision: 'accept',
    });
    expect(typeof acceptedBody.decidedAt).toBe('string');
    expect(acceptedBody.revisionAnchor).toEqual(acceptedSeed.revisionAnchor);
    const acceptedAnchor = acceptedBody.revisionAnchor as EditorRevisionAnchor;
    expect(acceptedAnchor.partName).toBe('/word/document.xml');
    expect(acceptedAnchor.revisions.length).toBeGreaterThan(1);
    expect(acceptedAnchor.revisions[0]).toMatchObject({
      author: 'Lexon AI (on behalf of Decision Owner)',
    });
    expect(acceptedAnchor.revisions[0]).not.toHaveProperty('handle');

    const duplicate = await decide(api.owner, acceptedSeed, 'accept');
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual(acceptedBody);
    const conflicting = await decide(api.owner, acceptedSeed, 'reject');
    expect(conflicting.status).toBe(409);
    const acceptedList = await list(api.viewer, acceptedSeed.documentId);
    expect(acceptedList.status).toBe(200);
    const acceptedListBody = (await acceptedList.json()) as {
      edits: Array<Record<string, unknown>>;
    };
    expect(acceptedListBody.edits[0]).toMatchObject({
      editId: acceptedSeed.editId,
      status: 'accepted',
      decidedByUserId: api.owner.userId,
      decidedAt: acceptedBody.decidedAt,
      revisionAnchor: acceptedSeed.revisionAnchor,
    });

    const rejected = await decide(api.editor, rejectedSeed, 'reject');
    expect(rejected.status).toBe(200);
    const rejectedBody = (await rejected.json()) as Record<string, unknown>;
    expect(rejectedBody).toMatchObject({
      editId: rejectedSeed.editId,
      status: 'rejected',
      decision: 'reject',
    });

    const pools = createPlatformPools(services);
    try {
      const rows = await pools.migrator.query(
        `SELECT e.status,e.decided_by_user_id::text,e.decided_at,e.revision_anchor::text,
           v.id::text AS decision_version_id,v.origin,v.parent_version_id::text,
           v.status AS decision_version_status,v.editor_quarantine_object_key,
           (SELECT count(*)::int FROM ops.outbox o
             WHERE o.org_id=$1 AND o.type='document.process.v1'
               AND o.payload->>'documentVersionId'=v.id::text) AS outbox_count
         FROM app.document_edits e
         LEFT JOIN LATERAL (
           SELECT * FROM app.document_versions candidate
           WHERE candidate.org_id=e.org_id AND candidate.document_id=e.document_id
             AND candidate.origin='user_edit' AND candidate.parent_version_id=e.result_version_id
           ORDER BY candidate.created_at DESC LIMIT 1
         ) v ON true
         WHERE e.org_id=$1 AND e.id=ANY($2::uuid[])
         ORDER BY e.id`,
        [api.orgId, [acceptedSeed.editId, rejectedSeed.editId]],
      );
      expect(rows.rows).toHaveLength(2);
      const byEdit = new Map(
        rows.rows.map((row) => [
          row.decided_by_user_id === api.owner.userId ? 'accept' : 'reject',
          row,
        ]),
      );
      const acceptedRow = byEdit.get('accept')!;
      expect(acceptedRow).toMatchObject({
        status: 'accepted',
        decided_by_user_id: api.owner.userId,
        origin: 'user_edit',
        parent_version_id: acceptedSeed.aiVersionId,
        decision_version_status: 'uploaded',
        outbox_count: 1,
      });
      expect(acceptedRow.decided_at).toBeInstanceOf(Date);
      expect(JSON.parse(acceptedRow.revision_anchor)).toEqual(
        acceptedSeed.revisionAnchor,
      );
      expect(acceptedRow.editor_quarantine_object_key).toMatch(
        /^quarantine\//u,
      );
      const rejectedRow = byEdit.get('reject')!;
      expect(rejectedRow).toMatchObject({
        status: 'rejected',
        decided_by_user_id: api.editor.userId,
        origin: 'user_edit',
        parent_version_id: rejectedSeed.aiVersionId,
        decision_version_status: 'uploaded',
        outbox_count: 1,
      });
      const versionCount = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_versions
         WHERE org_id=$1 AND document_id=$2 AND origin='user_edit'`,
        [api.orgId, acceptedSeed.documentId],
      );
      expect(versionCount.rows[0]!.count).toBe(1);
      const audit = await pools.migrator.query(
        `SELECT type,actor_user_id::text,metadata::text AS metadata,
           metadata->>'editId' AS edit_id,metadata->>'resultVersionId' AS result_version_id,
           metadata->>'revisionCount' AS revision_count
         FROM ops.audit_events
         WHERE org_id=$1 AND type IN ('document.ai_edit.accepted.v1','document.ai_edit.rejected.v1')
         ORDER BY type`,
        [api.orgId],
      );
      expect(audit.rows.map((row) => row.type)).toEqual([
        'document.ai_edit.accepted.v1',
        'document.ai_edit.rejected.v1',
      ]);
      expect(audit.rows[0]).toMatchObject({
        actor_user_id: api.owner.userId,
        edit_id: acceptedSeed.editId,
        result_version_id: acceptedSeed.aiVersionId,
      });
      expect(audit.rows[1]).toMatchObject({
        actor_user_id: api.editor.userId,
        edit_id: rejectedSeed.editId,
        result_version_id: rejectedSeed.aiVersionId,
      });
      for (const row of audit.rows) {
        expect(row.metadata).not.toContain('within 7 days');
        expect(row.metadata).not.toContain('within 30 days');
        expect(row.metadata).not.toContain('contract.docx');
      }

      for (const [row, expectedText, absentText] of [
        [acceptedRow, 'within 30 days', 'within 7 days'],
        [rejectedRow, 'within 7 days', 'within 30 days'],
      ] as const) {
        const plaintext = await readEncryptedObject({
          api,
          services,
          encrypted,
          key: row.editor_quarantine_object_key,
          objectId: row.decision_version_id,
        });
        expect(await editor.listChanges({ bytes: plaintext })).toHaveLength(0);
        const xml = documentXml(plaintext);
        expect(xml).toContain(expectedText);
        expect(xml).not.toContain(absentText);
      }
    } finally {
      await pools.close();
    }
  } finally {
    await editor.close();
    await storage.close();
    await api.app.close();
  }
});

test('stale anchors, legal holds, and worker failures do not rewrite a prior decision state', async ({
  services,
}) => {
  const api = await boot(services);
  const editor = new EigenpalEditorPort({
    size: 1,
    queueLimit: 4,
    timeoutMs: 10000,
  });
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const encrypted = new EncryptedObjectStorage(storage);
  try {
    const staleSeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const heldSeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const brokenSeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const librarySeed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
      library: true,
    });
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE app.document_edits
         SET revision_anchor=jsonb_set(revision_anchor,'{revisions,0,id}','"missing"')
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, staleSeed.editId],
      );
      await pools.migrator.query(
        `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES($1,$2,'document',$3,$4)`,
        [api.orgId, randomUUID(), heldSeed.documentId, api.owner.userId],
      );
      const brokenKey = `active/${api.orgId}/${brokenSeed.aiVersionId}`;
      await writeEncryptedObject({
        api,
        services,
        encrypted,
        key: brokenKey,
        objectId: brokenSeed.aiVersionId,
        plaintext: new Uint8Array([1, 2, 3, 4]),
      });
    } finally {
      await pools.close();
    }
    const decide = async (
      seed: { documentId: string; editId: string },
      decision: 'accept' | 'reject' = 'accept',
    ) =>
      fetch(
        `${api.origin}/api/projects/${api.projectId}/documents/${seed.documentId}/editor/edits/${seed.editId}/decision`,
        {
          method: 'POST',
          headers: api.headers(api.owner.cookieHeaders),
          body: JSON.stringify({ decision }),
        },
      );

    const libraryAccepted = await fetch(
      `${api.origin}/api/library/personal/files/documents/${librarySeed.documentId}/editor/edits/${librarySeed.editId}/decision`,
      {
        method: 'POST',
        headers: api.headers(api.owner.cookieHeaders),
        body: JSON.stringify({ decision: 'accept' }),
      },
    );
    expect(libraryAccepted.status).toBe(200);
    expect(await libraryAccepted.json()).toMatchObject({
      editId: librarySeed.editId,
      status: 'accepted',
    });

    const stale = await decide(staleSeed);
    expect(stale.status).toBe(409);
    const held = await decide(heldSeed);
    expect(held.status).toBe(409);
    const broken = await decide(brokenSeed);
    expect(broken.status).toBe(500);
    expect((await broken.json()).error?.message).not.toContain('within');

    const verify = createPlatformPools(services);
    try {
      const rows = await verify.migrator.query(
        `SELECT id::text,status,decided_by_user_id::text,decided_at
         FROM app.document_edits WHERE org_id=$1 AND id=ANY($2::uuid[])
         ORDER BY id`,
        [api.orgId, [staleSeed.editId, heldSeed.editId, brokenSeed.editId]],
      );
      const byId = new Map(rows.rows.map((row) => [row.id, row]));
      expect(byId.get(staleSeed.editId)).toMatchObject({
        status: 'stale',
        decided_by_user_id: null,
        decided_at: null,
      });
      for (const seed of [heldSeed, brokenSeed])
        expect(byId.get(seed.editId)).toMatchObject({
          status: 'pending',
          decided_by_user_id: null,
          decided_at: null,
        });
      const versions = await verify.migrator.query(
        `SELECT count(*)::int AS count FROM app.document_versions
         WHERE org_id=$1 AND document_id=ANY($2::uuid[]) AND origin='user_edit'`,
        [
          api.orgId,
          [staleSeed.documentId, heldSeed.documentId, brokenSeed.documentId],
        ],
      );
      expect(versions.rows[0]!.count).toBe(0);
      const libraryEdit = await verify.migrator.query(
        `SELECT status,decided_by_user_id::text FROM app.document_edits
         WHERE org_id=$1 AND id=$2`,
        [api.orgId, librarySeed.editId],
      );
      expect(libraryEdit.rows[0]).toMatchObject({
        status: 'accepted',
        decided_by_user_id: api.owner.userId,
      });
    } finally {
      await verify.close();
    }
  } finally {
    await editor.close();
    await storage.close();
    await api.app.close();
  }
});

test('version deletion refuses AI edit provenance with a typed conflict', async ({
  services,
}) => {
  const api = await boot(services);
  const editor = new EigenpalEditorPort({
    size: 1,
    queueLimit: 4,
    timeoutMs: 10000,
  });
  const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
  const encrypted = new EncryptedObjectStorage(storage);
  try {
    const seed = await seedPendingEdit({
      api,
      services,
      editor,
      storage,
      encrypted,
    });
    const base = `${api.origin}/api/projects/${api.projectId}/documents/${seed.documentId}/editor`;
    const lock = await fetch(`${base}/lock`, {
      method: 'POST',
      headers: api.headers(api.owner.cookieHeaders),
      body: '{}',
    });
    expect(lock.status).toBe(201);

    for (const versionId of [seed.aiVersionId, seed.sourceVersionId]) {
      const deleted = await fetch(`${base}/versions/${versionId}`, {
        method: 'DELETE',
        headers: api.headers(api.owner.cookieHeaders),
      });
      expect(deleted.status).toBe(409);
    }

    const pools = createPlatformPools(services);
    try {
      const rows = await pools.migrator.query(
        `SELECT
           (SELECT count(*)::int FROM app.document_versions
             WHERE org_id=$1 AND document_id=$2) AS versions,
           (SELECT status FROM app.document_edits
             WHERE org_id=$1 AND id=$3) AS edit_status`,
        [api.orgId, seed.documentId, seed.editId],
      );
      expect(rows.rows[0]).toEqual({ versions: 2, edit_status: 'pending' });
    } finally {
      await pools.close();
    }
  } finally {
    await editor.close();
    await storage.close();
    await api.app.close();
  }
});
