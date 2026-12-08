import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import {
  LibraryDocumentSearchResultSchema,
  type LibraryDocumentSearchResult,
} from '@lexon/contracts';

/** F7.2 task 7 — library filename search. These tests prove the flat
 * collection-wide ILIKE lane, the closed file-type families, keyset
 * pagination, and the library access boundary against the real API, database,
 * RLS policies, and auth/session stack. Folder-aware listing is deliberately
 * task 3 scope; the non-search lane asserted here is only the minimal flat
 * collection list needed to operate this endpoint before folders land. */

const password = 'Library-search-42!';

type LibraryScope = 'personal' | 'firm';
type LibraryKind = 'files' | 'templates';

interface LibraryDocumentSeed {
  orgId: string;
  ownerUserId: string;
  scope: LibraryScope;
  kind?: LibraryKind;
  folderId?: string | null;
  displayName: string;
  mediaType: string;
  createdAt: string;
}

type LibraryListBody = LibraryDocumentSearchResult;

function libraryListBody(value: unknown): LibraryListBody {
  return LibraryDocumentSearchResultSchema.parse(value);
}

function sha256hex(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-library-search-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  const pools = createPlatformPools(services);

  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }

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

  async function seedTeam(
    members: ReadonlyArray<{
      userId: string;
      role: 'owner' | 'admin' | 'member';
    }>,
  ) {
    const orgId = randomUUID();
    const client = await pools.migrator.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
         VALUES ($1,'Library search team',$2,clock_timestamp(),'team','active')`,
        [orgId, `library-search-${randomUUID()}`],
      );
      for (const member of members) {
        await client.query(
          `INSERT INTO auth.member(id,organization_id,user_id,role,created_at)
           VALUES ($1,$2,$3,$4,clock_timestamp())`,
          [randomUUID(), orgId, member.userId, member.role],
        );
      }
      await client.query('COMMIT');
      return { id: orgId };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async function scenario() {
    const owner = await signIn('Library owner');
    const member = await signIn('Library member');
    const outsider = await signIn('Library outsider');
    const team = await seedTeam([
      { userId: owner.userId, role: 'owner' },
      { userId: member.userId, role: 'member' },
    ]);
    for (const user of [owner, member]) await activate(user, team.id);
    return { owner, member, outsider, team };
  }

  async function seedFolder(input: {
    orgId: string;
    ownerUserId: string;
    scope: LibraryScope;
    kind?: LibraryKind;
    parentId?: string | null;
    name: string;
  }) {
    const folderId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8)`,
      [
        input.orgId,
        folderId,
        input.scope,
        input.kind ?? 'files',
        input.scope === 'personal' ? input.ownerUserId : null,
        input.parentId ?? null,
        input.name,
        input.ownerUserId,
      ],
    );
    return folderId;
  }

  async function seedDocument(input: LibraryDocumentSeed) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const kind = input.kind ?? 'files';
    const libraryOwner = input.scope === 'personal' ? input.ownerUserId : null;
    const objectKey = `active/${input.orgId}/${versionId}`;
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
       VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,1,$9::timestamptz,$9::timestamptz)`,
      [
        input.orgId,
        documentId,
        input.scope,
        kind,
        libraryOwner,
        input.folderId ?? null,
        input.ownerUserId,
        input.displayName,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,created_at,updated_at)
       VALUES ($1,$2,$3,1,$4,$5,$6,decode($7,'hex'),$8,'ready',$9,$10::timestamptz,$10::timestamptz)`,
      [
        input.orgId,
        versionId,
        documentId,
        input.displayName,
        input.mediaType,
        input.displayName.length,
        sha256hex(input.displayName),
        objectKey,
        input.ownerUserId,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
      [input.orgId, documentId, versionId],
    );
    return { documentId, versionId, objectKey };
  }

  function libraryUrl(scope: LibraryScope, kind: LibraryKind = 'files') {
    return `${origin}/api/library/${scope}/${kind}/documents`;
  }

  async function close() {
    await app.close();
    await pools.close();
  }

  return {
    origin,
    scenario,
    seedTeam,
    activate,
    seedFolder,
    seedDocument,
    libraryUrl,
    jsonHeaders,
    close,
  };
}

test('library filename search is flat across root and nested folders, case-insensitive, and collection-isolated', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, member, team } = await h.scenario();
    const parentFolder = await h.seedFolder({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      name: 'Contracts',
    });
    const nestedFolder = await h.seedFolder({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      parentId: parentFolder,
      name: 'Execution',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      folderId: parentFolder,
      displayName: 'Master services agreement.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      folderId: nestedFolder,
      displayName: 'services AGREEMENT execution.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      folderId: null,
      displayName: 'services AGREEMENT intake.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-03T00:00:00.000Z',
    });
    // Same needle in the other kind, the firm scope, and another member's
    // personal collection: none may leak into this collection's result.
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      kind: 'templates',
      displayName: 'services agreement template.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-04T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'firm',
      displayName: 'services agreement firm.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-05T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: member.userId,
      scope: 'personal',
      displayName: 'services agreement member.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-06T00:00:00.000Z',
    });

    const response = await fetch(
      `${h.libraryUrl('personal')}?query=${encodeURIComponent('SeRvIcEs AgReEmEnT')}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(response.status).toBe(200);
    const body = libraryListBody(await response.json());
    expect(body.items.map((row) => row.displayName)).toEqual([
      'services AGREEMENT intake.pdf',
      'services AGREEMENT execution.pdf',
      'Master services agreement.pdf',
    ]);
    expect(body.items.map((row) => row.folderId)).toEqual([
      null,
      nestedFolder,
      parentFolder,
    ]);
    expect(body.pageInfo.nextCursor).toBeNull();
    expect(JSON.stringify(body)).not.toContain('objectKey');
    expect(JSON.stringify(body)).not.toContain('quarantine');
  } finally {
    await h.close();
  }
});

test('library file-type filter uses the closed pdf, word, and image media families', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, team } = await h.scenario();
    const seeds = [
      {
        displayName: 'matching pdf.pdf',
        mediaType: 'application/pdf',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        displayName: 'matching docx.docx',
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
      {
        displayName: 'matching legacy.doc',
        mediaType: 'application/msword',
        createdAt: '2026-01-03T00:00:00.000Z',
      },
      {
        displayName: 'matching scan.png',
        mediaType: 'image/png',
        createdAt: '2026-01-04T00:00:00.000Z',
      },
      {
        displayName: 'matching photo.jpeg',
        mediaType: 'image/jpeg',
        createdAt: '2026-01-05T00:00:00.000Z',
      },
    ];
    for (const seed of seeds) {
      await h.seedDocument({
        orgId: team.id,
        ownerUserId: owner.userId,
        scope: 'personal',
        ...seed,
      });
    }

    const asNames = async (query: string) => {
      const response = await fetch(`${h.libraryUrl('personal')}?${query}`, {
        headers: h.jsonHeaders(owner.cookieHeaders),
      });
      expect(response.status).toBe(200);
      const body = libraryListBody(await response.json());
      return body.items.map((row) => row.displayName);
    };

    await expect(asNames('type=pdf')).resolves.toEqual(['matching pdf.pdf']);
    await expect(asNames(`query=matching&type=word`)).resolves.toEqual([
      'matching legacy.doc',
      'matching docx.docx',
    ]);
    await expect(asNames(`query=matching&type=image`)).resolves.toEqual([
      'matching photo.jpeg',
      'matching scan.png',
    ]);
  } finally {
    await h.close();
  }
});

test('library search keyset-paginates with an opaque cursor and rejects malformed pagination input', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, team } = await h.scenario();
    const names = ['match one.pdf', 'match two.pdf', 'match three.pdf'];
    for (const [index, displayName] of names.entries()) {
      await h.seedDocument({
        orgId: team.id,
        ownerUserId: owner.userId,
        scope: 'personal',
        displayName,
        mediaType: 'application/pdf',
        createdAt: `2026-01-0${index + 1}T00:00:00.000Z`,
      });
    }
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      displayName: 'unrelated newest.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-04T00:00:00.000Z',
    });

    const first = await fetch(
      `${h.libraryUrl('personal')}?query=match&limit=2`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(first.status).toBe(200);
    const page1 = libraryListBody(await first.json());
    expect(page1.items.map((row) => row.displayName)).toEqual([
      'match three.pdf',
      'match two.pdf',
    ]);
    expect(typeof page1.pageInfo.nextCursor).toBe('string');

    const second = await fetch(
      `${h.libraryUrl('personal')}?query=match&limit=2&cursor=${encodeURIComponent(page1.pageInfo.nextCursor!)}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(second.status).toBe(200);
    const page2 = libraryListBody(await second.json());
    expect(page2.items.map((row) => row.displayName)).toEqual([
      'match one.pdf',
    ]);
    expect(page2.pageInfo.nextCursor).toBeNull();
    expect(
      new Set([...page1.items, ...page2.items].map((row) => row.id)).size,
    ).toBe(3);

    for (const query of [
      'query=match&limit=2&cursor=not-a-cursor',
      'query=match&limit=0',
      'query=match&limit=101',
    ]) {
      const invalid = await fetch(`${h.libraryUrl('personal')}?${query}`, {
        headers: h.jsonHeaders(owner.cookieHeaders),
      });
      expect(invalid.status, query).toBe(400);
    }
  } finally {
    await h.close();
  }
});

test('personal results are owner-scoped, firm results are readable by an org member, and firm is absent from a personal workspace', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, member, outsider, team } = await h.scenario();
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      displayName: 'private owner precedent.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: member.userId,
      scope: 'personal',
      displayName: 'private member precedent.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'firm',
      displayName: 'firm precedent.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-03T00:00:00.000Z',
    });

    const ownerPersonal = await fetch(
      `${h.libraryUrl('personal')}?query=private`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(ownerPersonal.status).toBe(200);
    expect(
      libraryListBody(await ownerPersonal.json()).items.map(
        (row) => row.displayName,
      ),
    ).toEqual(['private owner precedent.pdf']);

    const memberPersonal = await fetch(
      `${h.libraryUrl('personal')}?query=private`,
      { headers: h.jsonHeaders(member.cookieHeaders) },
    );
    expect(memberPersonal.status).toBe(200);
    expect(
      libraryListBody(await memberPersonal.json()).items.map(
        (row) => row.displayName,
      ),
    ).toEqual(['private member precedent.pdf']);

    const firm = await fetch(`${h.libraryUrl('firm')}?query=firm`, {
      headers: h.jsonHeaders(member.cookieHeaders),
    });
    expect(firm.status).toBe(200);
    const firmBody = libraryListBody(await firm.json());
    expect(firmBody.items.map((row) => row.displayName)).toEqual([
      'firm precedent.pdf',
    ]);

    // The outsider's active workspace is their personal organization. A firm
    // collection does not exist there, so the existence-hiding answer is the
    // same 404 shape as any invisible collection.
    const missingFirm = await fetch(`${h.libraryUrl('firm')}?query=firm`, {
      headers: h.jsonHeaders(outsider.cookieHeaders),
    });
    expect(missingFirm.status).toBe(404);
  } finally {
    await h.close();
  }
});

test('library search treats LIKE metacharacters as literal input and rejects an unknown type', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const { owner, team } = await h.scenario();
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      displayName: '100% complete.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await h.seedDocument({
      orgId: team.id,
      ownerUserId: owner.userId,
      scope: 'personal',
      displayName: '100 percent complete.pdf',
      mediaType: 'application/pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });

    const literal = await fetch(
      `${h.libraryUrl('personal')}?query=${encodeURIComponent('100%')}`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(literal.status).toBe(200);
    expect(
      libraryListBody(await literal.json()).items.map((row) => row.displayName),
    ).toEqual(['100% complete.pdf']);

    const unknownType = await fetch(
      `${h.libraryUrl('personal')}?type=spreadsheet`,
      { headers: h.jsonHeaders(owner.cookieHeaders) },
    );
    expect(unknownType.status).toBe(400);
  } finally {
    await h.close();
  }
});
