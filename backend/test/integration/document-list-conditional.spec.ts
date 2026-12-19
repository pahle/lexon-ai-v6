import { createHash, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { expect, vi } from 'vitest';
import { PinoLogger } from 'nestjs-pino';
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

/** F CR-3/CR-4 — exact response-lifetime and validator regression proof for
 * the two document-list polling contracts. Documents are seeded directly in
 * their terminal readable state because this spec exercises list/conditional
 * behavior, not the processing pipeline; every mutation that invalidates a
 * tag is driven through the real API where such a public mutation exists. */

const password = 'Conditional-list-42!';
const weakTag = /^W\/"[0-9a-f]{64}"$/;

function sha256hex(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function uploadedCursor() {
  return Buffer.from(
    JSON.stringify([1, 'uploaded', '2026-01-01T00:00:00.000Z', randomUUID()]),
    'utf8',
  ).toString('base64url');
}

function nameCursor() {
  return Buffer.from(
    JSON.stringify([1, 'name', 'contract.pdf', randomUUID()]),
    'utf8',
  ).toString('base64url');
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-conditional-list-${randomUUID()}.json`,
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
  const pools = createPlatformPools(services);

  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }

  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }

  async function scenario() {
    const owner = await signIn('Conditional owner');
    const team = await organizations.seedTeam([owner.userId]);
    await security.identity(owner.cookieHeaders, (identity) =>
      switching.select(identity, team.id),
    );
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Conditional matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    return { owner, team, projectId: project.id };
  }

  async function seedMatterDocument(input: {
    orgId: string;
    projectId: string;
    ownerUserId: string;
    displayName: string;
    createdAt: string;
  }) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,1,$6::timestamptz,$6::timestamptz)`,
      [
        input.orgId,
        documentId,
        input.projectId,
        input.ownerUserId,
        input.displayName,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,created_at,updated_at)
       VALUES ($1,$2,$3,1,$4,'application/pdf',$5,decode($6,'hex'),$7,'ready',$8,$9::timestamptz,$9::timestamptz)`,
      [
        input.orgId,
        versionId,
        documentId,
        input.displayName,
        input.displayName.length,
        sha256hex(input.displayName),
        `active/${input.orgId}/${versionId}`,
        input.ownerUserId,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [input.orgId, documentId, versionId],
    );
    return { documentId, versionId };
  }

  async function seedLibraryDocument(input: {
    orgId: string;
    ownerUserId: string;
    displayName: string;
    createdAt: string;
  }) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
       VALUES ($1,$2,NULL,'personal','files',$3,NULL,$4,$5,1,$6::timestamptz,$6::timestamptz)`,
      [
        input.orgId,
        documentId,
        input.ownerUserId,
        input.ownerUserId,
        input.displayName,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,created_at,updated_at)
       VALUES ($1,$2,$3,1,$4,'application/pdf',$5,decode($6,'hex'),$7,'ready',$8,$9::timestamptz,$9::timestamptz)`,
      [
        input.orgId,
        versionId,
        documentId,
        input.displayName,
        input.displayName.length,
        sha256hex(input.displayName),
        `active/${input.orgId}/${versionId}`,
        input.ownerUserId,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [input.orgId, documentId, versionId],
    );
    return { documentId, versionId };
  }

  async function seedLibraryFolder(input: {
    orgId: string;
    ownerUserId: string;
    name: string;
  }) {
    const folderId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,NULL,'personal','files',$3,NULL,$4,$5)`,
      [input.orgId, folderId, input.ownerUserId, input.name, input.ownerUserId],
    );
    return folderId;
  }

  async function close() {
    await app.close();
    await Promise.all([proof.close(), pools.close()]);
  }

  return {
    origin,
    pools,
    scenario,
    seedMatterDocument,
    seedLibraryDocument,
    seedLibraryFolder,
    jsonHeaders,
    close,
  };
}

function captureApiLogger() {
  const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
  const spies = levels.map((level) => vi.spyOn(PinoLogger.prototype, level));
  return {
    assertNoDoubleWrite() {
      const rendered = spies
        .flatMap((spy) => spy.mock.calls)
        .map((call) => inspect(call, { depth: 8, compact: false }))
        .join('\n');
      // The two intentional invalid-cursor probes prove the spy is attached to
      // the real API logger; without that positive control an empty capture
      // would make the double-write assertion meaningless.
      expect(rendered).toContain('VALIDATION_ERROR');
      expect(rendered).not.toContain('ERR_HTTP_HEADERS_SENT');
    },
    restore() {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

async function expectValidationError(response: Response) {
  expect(response.status).toBe(400);
  const body = (await response.json()) as { error?: { code?: string } };
  expect(body.error?.code).toBe('VALIDATION_ERROR');
}

async function proveConditionalList(input: {
  url: string;
  headers: Headers;
  seedDocumentId: string;
  firstMutation: () => Promise<void>;
  raceMutation: () => Promise<void>;
  mismatchCursor: string;
  mutateUploaderName: () => Promise<void>;
}) {
  const logger = captureApiLogger();
  try {
    const get = (tag?: string, path = input.url) => {
      const headers = new Headers(input.headers);
      if (tag !== undefined) headers.set('if-none-match', tag);
      return fetch(path, { headers });
    };

    const first = await get();
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      items: Array<{ id: string; uploadedByName?: string }>;
      pageInfo: { nextCursor: string | null };
    };
    expect(firstBody.items.some((row) => row.id === input.seedDocumentId)).toBe(
      true,
    );
    expect(firstBody.items[0]?.uploadedByName).toBe('Conditional owner');
    const tag0 = first.headers.get('etag');
    expect(tag0).toMatch(weakTag);
    expect(first.headers.get('cache-control')).toBe('no-store');

    const repeat = await get(tag0!);
    expect(repeat.status).toBe(304);
    expect(repeat.headers.get('etag')).toBe(tag0);
    expect(repeat.headers.get('cache-control')).toBe('no-store');
    expect(await repeat.text()).toBe('');

    for (const malformed of ['garbage', '   ']) {
      const response = await get(malformed);
      expect(response.status, malformed).toBe(200);
      expect(response.headers.get('etag')).toBe(tag0);
      await response.arrayBuffer();
    }
    const multiple = await get(`"x", ${tag0}`);
    expect(multiple.status).toBe(304);
    expect(await multiple.text()).toBe('');
    const strongForm = await get(tag0!.slice(2));
    expect(strongForm.status).toBe(304);
    expect(await strongForm.text()).toBe('');

    await input.firstMutation();
    const afterMutation = await get(tag0!);
    expect(afterMutation.status).toBe(200);
    const tag1 = afterMutation.headers.get('etag');
    expect(tag1).toMatch(weakTag);
    expect(tag1).not.toBe(tag0);
    await afterMutation.arrayBuffer();

    await input.mutateUploaderName();
    const afterNameChange = await get(tag1!);
    expect(afterNameChange.status).toBe(200);
    const renamedBody = (await afterNameChange.json()) as {
      items: Array<{ id: string; uploadedByName?: string }>;
    };
    expect(
      renamedBody.items.find((row) => row.id === input.seedDocumentId)
        ?.uploadedByName,
    ).toBe('Conditional owner renamed');
    const tag2 = afterNameChange.headers.get('etag');
    expect(tag2).toMatch(weakTag);
    expect(tag2).not.toBe(tag1);

    const malformedCursor = new URL(input.url);
    malformedCursor.searchParams.set('cursor', 'not-a-cursor');
    await expectValidationError(
      await get(undefined, malformedCursor.toString()),
    );
    const mismatchedCursor = new URL(input.url);
    mismatchedCursor.searchParams.set('cursor', input.mismatchCursor);
    if (input.url.includes('/api/projects/'))
      mismatchedCursor.searchParams.set('sort', 'name');
    await expectValidationError(
      await get(undefined, mismatchedCursor.toString()),
    );

    // Twenty overlapping conditional polls race one committing mutation. An
    // overlapping poll may linearize before the mutation and legitimately
    // answer 304 with the pre-mutation tag; the strict post-mutation proof is
    // the final request below, which is issued only after the mutation
    // response has returned and must never reuse the old validator.
    const racePolls = Array.from({ length: 20 }, () =>
      get(tag2!).then(async (response) => ({
        status: response.status,
        etag: response.headers.get('etag'),
        body: await response.text(),
      })),
    );
    await input.raceMutation();
    const raced = await Promise.all(racePolls);
    for (const [index, response] of raced.entries()) {
      expect([200, 304], `race response ${index} status`).toContain(
        response.status,
      );
      if (response.status === 304) {
        expect(response.etag, `race response ${index} tag`).toBe(tag2);
        expect(response.body, `race response ${index} body`).toBe('');
      } else {
        expect(response.etag, `race response ${index} tag`).toMatch(weakTag);
      }
    }
    const postMutation = await get(tag2!);
    expect(postMutation.status).toBe(200);
    const tag3 = postMutation.headers.get('etag');
    expect(tag3).toMatch(weakTag);
    expect(tag3).not.toBe(tag2);
    await postMutation.arrayBuffer();
    const finalHit = await get(tag3!);
    expect(finalHit.status).toBe(304);
    expect(await finalHit.text()).toBe('');

    logger.assertNoDoubleWrite();
  } finally {
    logger.restore();
  }
}

test('matter document list conditional responses are single-write, fresh, and race-safe', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedMatterDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      ownerUserId: s.owner.userId,
      displayName: 'conditional-matter.pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await h.seedMatterDocument({
      orgId: s.team.id,
      projectId: s.projectId,
      ownerUserId: s.owner.userId,
      displayName: 'second-matter.pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const rename = async (displayName: string) => {
      const response = await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/${seeded.documentId}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ displayName }),
        },
      );
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    };
    await proveConditionalList({
      url: `${h.origin}/api/projects/${s.projectId}/documents`,
      headers,
      seedDocumentId: seeded.documentId,
      firstMutation: () => rename('renamed-matter.pdf'),
      raceMutation: () => rename('raced-matter.pdf'),
      mismatchCursor: uploadedCursor(),
      mutateUploaderName: async () => {
        await h.pools.migrator.query(
          'UPDATE auth."user" SET name=$2 WHERE id=$1',
          [s.owner.userId, 'Conditional owner renamed'],
        );
      },
    });
  } finally {
    await h.close();
  }
});

test('library document list conditional responses are single-write, fresh, and race-safe', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await h.seedLibraryDocument({
      orgId: s.team.id,
      ownerUserId: s.owner.userId,
      displayName: 'conditional-library.pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await h.seedLibraryDocument({
      orgId: s.team.id,
      ownerUserId: s.owner.userId,
      displayName: 'second-library.pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    const folderId = await h.seedLibraryFolder({
      orgId: s.team.id,
      ownerUserId: s.owner.userId,
      name: 'Conditional folder',
    });
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const move = async (targetFolderId: string | null) => {
      const response = await fetch(
        `${h.origin}/api/library/personal/files/documents/move`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ids: [seeded.documentId],
            targetFolderId,
          }),
        },
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as { succeeded: string[] };
      expect(body.succeeded).toEqual([seeded.documentId]);
    };
    await proveConditionalList({
      url: `${h.origin}/api/library/personal/files/documents`,
      headers,
      seedDocumentId: seeded.documentId,
      firstMutation: () => move(folderId),
      raceMutation: () => move(null),
      mismatchCursor: nameCursor(),
      mutateUploaderName: async () => {
        await h.pools.migrator.query(
          'UPDATE auth."user" SET name=$2 WHERE id=$1',
          [s.owner.userId, 'Conditional owner renamed'],
        );
      },
    });
  } finally {
    await h.close();
  }
});
