// F7 task 6 — upload race evidence. Concurrent completes converge through the
// session-file row lock: exactly one document, one version, one outbox row,
// identical responses. Concurrent version uploads allocate distinct ordered
// version numbers under the document row lock; current-version activation is
// the highest READY version regardless of commit order.
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { DocumentUploadRepository } from '../../src/infrastructure/db/index.js';

const password = 'Upload-races-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 race body\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

function fileInput(overrides: Record<string, unknown> = {}) {
  return {
    fileId: randomUUID(),
    name: 'race.pdf',
    mediaType: 'application/pdf',
    sizeBytes: pdfBytes.byteLength,
    sha256: sha256hex(pdfBytes),
    duplicateAction: 'keep_both',
    ...overrides,
  };
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-races-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  const owner = await proof.signIn({
    body: {
      name: 'Race owner',
      email: `${randomUUID()}@example.test`,
      password,
    },
  });
  const team = await organizations.seedTeam([owner.userId]);
  await security.identity(owner.cookieHeaders, (identity) =>
    switching.select(identity, team.id),
  );
  const created = await fetch(`${origin}/api/projects`, {
    method: 'POST',
    headers: jsonHeaders(owner.cookieHeaders),
    body: JSON.stringify({ name: 'Race matter' }),
  });
  if (created.status !== 201) throw new Error('Project fixture failed');
  const project = (await created.json()) as { id: string };
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  async function uploadAndComplete(files: unknown[]) {
    const sessionResponse = await fetch(
      `${origin}/api/projects/${project.id}/upload-sessions`,
      {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ files }),
      },
    );
    if (sessionResponse.status !== 201)
      throw new Error(`Session fixture failed: HTTP ${sessionResponse.status}`);
    return (await sessionResponse.json()) as {
      id: string;
      files: { id: string; uploadUrl?: string }[];
    };
  }
  return {
    origin,
    owner,
    team,
    projectId: project.id,
    pools,
    jsonHeaders,
    uploadAndComplete,
    async close() {
      await app.close();
      await pools.close();
    },
  };
}

test('concurrent completes converge: one document, one version, one outbox, identical responses', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const session = await api.uploadAndComplete([fileInput()]);
    const file = session.files[0]!;
    await fetch(file.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(pdfBytes),
          'hex',
        ).toString('base64'),
      },
      body: pdfBytes,
    });
    const complete = () =>
      fetch(
        `${api.origin}/api/projects/${api.projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
        { method: 'POST', headers: api.jsonHeaders(api.owner.cookieHeaders) },
      );
    // Fire five completes inside the same tick — the row lock serializes them.
    const responses = await Promise.all([
      complete(),
      complete(),
      complete(),
      complete(),
      complete(),
    ]);
    const bodies = await Promise.all(
      responses.map(async (response) => {
        expect(response.status).toBe(200);
        return (await response.json()) as {
          documentId: string;
          documentVersionId: string;
        };
      }),
    );
    const first = bodies[0]!;
    for (const body of bodies) {
      expect(body.documentId).toBe(first.documentId);
      expect(body.documentVersionId).toBe(first.documentVersionId);
    }
    const counts = await api.pools.migrator.query(
      `SELECT
         (SELECT count(*) FROM app.documents WHERE org_id=$1) AS documents,
         (SELECT count(*) FROM app.document_versions WHERE org_id=$1) AS versions,
         (SELECT count(*) FROM ops.outbox o JOIN app.document_versions v
           ON v.org_id=o.org_id
           WHERE o.org_id=$1 AND o.type='document.process.v1') AS outbox`,
      [api.team.id],
    );
    expect(Number(counts.rows[0]!.documents)).toBe(1);
    expect(Number(counts.rows[0]!.versions)).toBe(1);
    expect(Number(counts.rows[0]!.outbox)).toBe(1);
  } finally {
    await api.close();
  }
});

test('concurrent new-version uploads allocate ordered distinct versions under the document lock', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    // v1 establishes the target document.
    const first = await api.uploadAndComplete([fileInput()]);
    const firstFile = first.files[0]!;
    await fetch(firstFile.uploadUrl!, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(pdfBytes),
          'hex',
        ).toString('base64'),
      },
      body: pdfBytes,
    });
    const completeOnce = await fetch(
      `${api.origin}/api/projects/${api.projectId}/upload-sessions/${first.id}/files/${firstFile.id}/complete`,
      { method: 'POST', headers: api.jsonHeaders(api.owner.cookieHeaders) },
    );
    const v1 = (await completeOnce.json()) as { documentId: string };
    // Two concurrent new-version uploads against the same document.
    const input = () =>
      fileInput({
        duplicateAction: 'upload_as_new_version',
        targetDocumentId: v1.documentId,
      });
    const [sessionA, sessionB] = await Promise.all([
      api.uploadAndComplete([input()]),
      api.uploadAndComplete([input()]),
    ]);
    for (const session of [sessionA, sessionB]) {
      const file = session.files[0]!;
      await fetch(file.uploadUrl!, {
        method: 'PUT',
        headers: {
          'content-type': 'application/pdf',
          'x-amz-checksum-sha256': Buffer.from(
            sha256hex(pdfBytes),
            'hex',
          ).toString('base64'),
        },
        body: pdfBytes,
      });
    }
    const completeFor = (session: { id: string; files: { id: string }[] }) =>
      fetch(
        `${api.origin}/api/projects/${api.projectId}/upload-sessions/${session.id}/files/${session.files[0]!.id}/complete`,
        { method: 'POST', headers: api.jsonHeaders(api.owner.cookieHeaders) },
      );
    const [completeA, completeB] = await Promise.all([
      completeFor(sessionA),
      completeFor(sessionB),
    ]);
    expect(completeA.status).toBe(200);
    expect(completeB.status).toBe(200);
    const versions = await api.pools.migrator.query(
      `SELECT version_number FROM app.document_versions
       WHERE org_id=$1 AND document_id=$2 ORDER BY version_number`,
      [api.team.id, v1.documentId],
    );
    const numbers = (versions.rows as { version_number: number }[]).map(
      (row) => row.version_number,
    );
    // Committed in order under the document lock: exactly 1,2,3 — no gaps,
    // no duplicates, no lost updates.
    expect(numbers).toEqual([1, 2, 3]);
  } finally {
    await api.close();
  }
});

test('activation: highest ready version becomes current even when a lower one is still processing', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    // Directly seeded document + versions: v1 ready, v2 processing (uploaded),
    // v3 ready — current must be v3. Exercises the worker-facing
    // recomputeCurrentVersion activation primitive.
    const documentId = randomUUID();
    const [v1, v2, v3] = [randomUUID(), randomUUID(), randomUUID()];
    const client = await api.pools.migrator.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name)
         VALUES ($1,$2,$3,$4,'activation.pdf')`,
        [api.team.id, documentId, api.projectId, api.owner.userId],
      );
      for (const [id, number, status] of [
        [v1, 1, 'ready'],
        [v2, 2, 'uploaded'],
        [v3, 3, 'ready'],
      ] as const) {
        await client.query(
          `INSERT INTO app.document_versions(
             org_id,id,document_id,version_number,original_file_name,media_type,
             size_bytes,sha256,status,created_by_user_id,object_key)
           VALUES ($1,$2,$3,$4,'activation.pdf','application/pdf',100,
             decode($5,'hex'),$6,$7,$8)`,
          [
            api.team.id,
            id,
            documentId,
            number,
            'ab'.repeat(32),
            status,
            api.owner.userId,
            status === 'ready' ? `documents/x/${id}` : null,
          ],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const database = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 5000,
    });
    const repository = new DocumentUploadRepository();
    try {
      // The tenant transaction commits the activation; the post-commit read
      // proves the stored value, not just the RETURNING payload.
      const returned = await database.withTenant(
        { orgId: api.team.id, userId: api.owner.userId },
        (tx) => repository.recomputeCurrentVersion(tx, documentId),
      );
      expect(returned).toBe(v3);
      const row = await api.pools.migrator.query(
        `SELECT current_version_id FROM app.documents WHERE org_id=$1 AND id=$2`,
        [api.team.id, documentId],
      );
      expect(
        (row.rows as { current_version_id: string }[])[0]!.current_version_id,
      ).toBe(v3);
    } finally {
      await database.close();
    }
  } finally {
    await api.close();
  }
});
