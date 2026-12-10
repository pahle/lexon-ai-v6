import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import {
  MEMORY_AUDIT_EVENT_TYPES,
  MEMORY_ITEM_LIMIT,
  MemoryItemSchema,
  MemoryScopeStateSchema,
} from '@lexon/contracts';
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

const password = 'Memory-api-42!';
const personalProbe = 'synthetic personal memory probe';
const matterProbe = 'synthetic matter memory probe';

type Actor = { cookieHeaders: Headers };

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-memory-${randomUUID()}.json`,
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
  async function activate(actor: Actor, orgId: string) {
    await security.identity(actor.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  function jsonHeaders(actor: Actor) {
    const headers = new Headers(actor.cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  async function api(
    actor: Actor,
    method: string,
    path: string,
    body?: unknown,
  ) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: jsonHeaders(actor),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = response.status === 204 ? null : await response.json();
    return { status: response.status, json };
  }
  async function memoryAuditRows(orgId: string) {
    return (
      await pools.migrator.query(
        `SELECT type,outcome,actor_user_id,org_id,metadata
         FROM ops.audit_events
         WHERE org_id=$1 AND type LIKE 'memory.%'
         ORDER BY occurred_at,event_id`,
        [orgId],
      )
    ).rows as Array<{
      type: string;
      outcome: string;
      actor_user_id: string | null;
      org_id: string;
      metadata: Record<string, unknown>;
    }>;
  }
  async function close() {
    await app.close();
    await pools.close();
  }
  return {
    origin,
    signIn,
    activate,
    api,
    organizations,
    pools,
    memoryAuditRows,
    close,
  };
}

function expectZeroK1Audit(
  rows: Array<{ type: string; metadata: Record<string, unknown> }>,
  probes: string[],
) {
  const serialized = JSON.stringify(rows);
  for (const probe of probes) expect(serialized).not.toContain(probe);
  expect(serialized).not.toMatch(/previousContent|content|text|error/i);
  const allowed = new Set([
    'scope',
    'projectId',
    'itemId',
    'source',
    'count',
    'enabled',
    'runId',
    'operationId',
    'operation',
    'targetItemId',
  ]);
  for (const row of rows) {
    expect(MEMORY_AUDIT_EVENT_TYPES).toContain(row.type);
    for (const key of Object.keys(row.metadata))
      expect(allowed.has(key), `unexpected metadata key ${key}`).toBe(true);
  }
}

async function seedPersonalItems(
  pools: ReturnType<typeof createPlatformPools>,
  input: { orgId: string; userId: string; count: number },
) {
  await pools.migrator.query(
    `INSERT INTO app.memory_items
       (org_id,id,scope,user_id,content,source,created_by,updated_by)
     SELECT $1,gen_random_uuid(),'user',$2,
       'synthetic cap fixture ' || gs,'manual',$2,$2
     FROM generate_series(1,$3) gs`,
    [input.orgId, input.userId, input.count],
  );
}

async function personalCount(
  pools: ReturnType<typeof createPlatformPools>,
  input: { orgId: string; userId: string },
) {
  const rows = (
    await pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.memory_items
       WHERE org_id=$1 AND scope='user' AND user_id=$2`,
      [input.orgId, input.userId],
    )
  ).rows as Array<{ count: number }>;
  return rows[0]!.count;
}

test('personal memory validates boundaries, caps, confirms clear-all, isolates scope owners/orgs and audits zero-K1', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const owner = await h.signIn('Memory owner');
    const other = await h.signIn('Memory other');
    const teamA = await h.organizations.seedTeam([owner.userId, other.userId]);
    const teamB = await h.organizations.seedTeam([owner.userId]);
    await h.activate(owner, teamA.id);
    await h.activate(other, teamA.id);

    const initial = await h.api(owner, 'GET', '/api/memory/personal');
    expect(initial.status).toBe(200);
    expect(MemoryScopeStateSchema.parse(initial.json)).toEqual({
      enabled: true,
      items: [],
      count: 0,
      limit: MEMORY_ITEM_LIMIT,
    });

    // 499/500 pass after trim; 501 and unsafe control characters are refused.
    for (const length of [499, 500]) {
      const created = await h.api(owner, 'POST', '/api/memory/personal/items', {
        content: ` ${'x'.repeat(length)}`,
      });
      expect(created.status).toBe(201);
      const item = MemoryItemSchema.parse(created.json);
      expect(Array.from(item.content)).toHaveLength(length);
      const removed = await h.api(
        owner,
        'DELETE',
        `/api/memory/personal/items/${item.id}`,
      );
      expect(removed.status).toBe(204);
    }
    for (const content of [
      'x'.repeat(501),
      ' \r\n ',
      'synthetic\vmemory',
      'synthetic\x7fmemory',
    ]) {
      const refused = await h.api(owner, 'POST', '/api/memory/personal/items', {
        content,
      });
      expect(refused.status).toBe(400);
    }

    const created = await h.api(owner, 'POST', '/api/memory/personal/items', {
      content: `  ${personalProbe}\r\nsecond line  `,
    });
    expect(created.status).toBe(201);
    const item = MemoryItemSchema.parse(created.json);
    expect(item).toMatchObject({
      scope: 'user',
      projectId: null,
      source: 'manual',
      sourceChatId: null,
      content: `${personalProbe}\nsecond line`,
    });

    const updated = await h.api(
      owner,
      'PATCH',
      `/api/memory/personal/items/${item.id}`,
      { content: `${personalProbe} updated` },
    );
    expect(updated.status).toBe(200);
    expect(MemoryItemSchema.parse(updated.json).content).toBe(
      `${personalProbe} updated`,
    );

    // Another authenticated user in the same organization cannot see or write
    // this user's personal memory, even with the exact item id.
    const otherList = await h.api(other, 'GET', '/api/memory/personal');
    expect(otherList.status).toBe(200);
    expect(otherList.json.count).toBe(0);
    for (const method of ['PATCH', 'DELETE']) {
      const denied = await h.api(
        other,
        method,
        `/api/memory/personal/items/${item.id}`,
        method === 'PATCH' ? { content: 'synthetic overwrite' } : undefined,
      );
      expect(denied.status).toBe(404);
    }

    // Switching organizations isolates personal memory per tenant, and the
    // row remains intact when the user switches back.
    await h.activate(owner, teamB.id);
    const isolated = await h.api(owner, 'GET', '/api/memory/personal');
    expect(isolated.status).toBe(200);
    expect(isolated.json.count).toBe(0);
    const crossOrg = await h.api(
      owner,
      'PATCH',
      `/api/memory/personal/items/${item.id}`,
      { content: 'synthetic cross-org overwrite' },
    );
    expect(crossOrg.status).toBe(404);
    await h.activate(owner, teamA.id);
    const restored = await h.api(owner, 'GET', '/api/memory/personal');
    expect(restored.json.count).toBe(1);

    const deleted = await h.api(
      owner,
      'DELETE',
      `/api/memory/personal/items/${item.id}`,
    );
    expect(deleted.status).toBe(204);

    // Cap semantics: 99 seeded + one API create reaches exactly 100; the
    // 101st is refused without deleting or mutating any existing row.
    await seedPersonalItems(h.pools, {
      orgId: teamA.id,
      userId: owner.userId,
      count: 99,
    });
    const hundredth = await h.api(owner, 'POST', '/api/memory/personal/items', {
      content: 'synthetic hundredth memory',
    });
    expect(hundredth.status).toBe(201);
    const overCap = await h.api(owner, 'POST', '/api/memory/personal/items', {
      content: 'synthetic one hundred first memory',
    });
    expect(overCap.status).toBe(422);
    expect(
      await personalCount(h.pools, { orgId: teamA.id, userId: owner.userId }),
    ).toBe(MEMORY_ITEM_LIMIT);

    const wrongCount = await h.api(
      owner,
      'DELETE',
      '/api/memory/personal/items',
      {
        expectedCount: 99,
      },
    );
    expect(wrongCount.status).toBe(409);
    expect(
      await personalCount(h.pools, { orgId: teamA.id, userId: owner.userId }),
    ).toBe(MEMORY_ITEM_LIMIT);
    const cleared = await h.api(owner, 'DELETE', '/api/memory/personal/items', {
      expectedCount: MEMORY_ITEM_LIMIT,
    });
    expect(cleared.status).toBe(204);
    expect(
      await personalCount(h.pools, { orgId: teamA.id, userId: owner.userId }),
    ).toBe(0);

    const settingsBefore = await h.pools.migrator.query(
      `SELECT count(*)::int AS count FROM app.memory_settings
       WHERE org_id=$1 AND scope='user' AND user_id=$2`,
      [teamA.id, owner.userId],
    );
    expect(settingsBefore.rows[0]!.count).toBe(0);
    const off = await h.api(owner, 'PATCH', '/api/memory/personal/settings', {
      enabled: false,
    });
    expect(off.status).toBe(200);
    expect(off.json).toEqual({ enabled: false });
    const on = await h.api(owner, 'PATCH', '/api/memory/personal/settings', {
      enabled: true,
    });
    expect(on.status).toBe(200);
    expect(on.json).toEqual({ enabled: true });
    const settingsRows = await h.pools.migrator.query(
      `SELECT enabled FROM app.memory_settings
       WHERE org_id=$1 AND scope='user' AND user_id=$2`,
      [teamA.id, owner.userId],
    );
    expect(settingsRows.rows).toEqual([{ enabled: true }]);

    const rows = await h.memoryAuditRows(teamA.id);
    const types = rows.map((row) => row.type);
    for (const type of [
      'memory.item_created.v1',
      'memory.item_updated.v1',
      'memory.item_deleted.v1',
      'memory.scope_cleared.v1',
      'memory.scope_toggled.v1',
    ])
      expect(types).toContain(type);
    const clear = rows.find((row) => row.type === 'memory.scope_cleared.v1');
    expect(clear?.metadata).toMatchObject({ scope: 'user', count: 100 });
    expect(rows.every((row) => row.actor_user_id === owner.userId)).toBe(true);
    expectZeroK1Audit(rows, [personalProbe]);
  } finally {
    await h.close();
  }
});

test('matter memory enforces owner/editor writes, viewer reads, uniform hiding and project-scoped zero-K1 audit', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const owner = await h.signIn('Matter owner');
    const editor = await h.signIn('Matter editor');
    const viewer = await h.signIn('Matter viewer');
    const member = await h.signIn('Matter nonmember');
    const team = await h.organizations.seedTeam([
      owner.userId,
      editor.userId,
      viewer.userId,
      member.userId,
    ]);
    for (const actor of [owner, editor, viewer, member])
      await h.activate(actor, team.id);

    const project = await h.api(owner, 'POST', '/api/projects', {
      name: 'Memory matter',
    });
    expect(project.status).toBe(201);
    const projectId = project.json.id as string;
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      const added = await h.api(
        owner,
        'POST',
        `/api/projects/${projectId}/members`,
        { userId: user.userId, role },
      );
      expect(added.status).toBe(201);
    }

    const base = `/api/projects/${projectId}/memory`;
    const ownerCreated = await h.api(owner, 'POST', `${base}/items`, {
      content: matterProbe,
    });
    expect(ownerCreated.status).toBe(201);
    const ownerItem = MemoryItemSchema.parse(ownerCreated.json);
    expect(ownerItem).toMatchObject({
      scope: 'project',
      projectId,
      source: 'manual',
      sourceChatId: null,
    });
    const editorCreated = await h.api(editor, 'POST', `${base}/items`, {
      content: 'synthetic editor memory',
    });
    expect(editorCreated.status).toBe(201);
    const editorItem = MemoryItemSchema.parse(editorCreated.json);

    const viewerState = await h.api(viewer, 'GET', base);
    expect(viewerState.status).toBe(200);
    const viewerParsed = MemoryScopeStateSchema.parse(viewerState.json);
    expect(viewerParsed.count).toBe(2);
    expect(viewerParsed.canEdit).toBe(false);
    expect(viewerParsed.items.map((item) => item.id).sort()).toEqual(
      [ownerItem.id, editorItem.id].sort(),
    );
    const ownerState = MemoryScopeStateSchema.parse(
      (await h.api(owner, 'GET', base)).json,
    );
    expect(ownerState.canEdit).toBe(true);

    // Viewers may read but every write family is forbidden.
    for (const attempt of [
      ['POST', `${base}/items`, { content: 'synthetic viewer memory' }],
      [
        'PATCH',
        `${base}/items/${ownerItem.id}`,
        { content: 'synthetic viewer overwrite' },
      ],
      ['DELETE', `${base}/items/${ownerItem.id}`, undefined],
      ['PATCH', `${base}/settings`, { enabled: false }],
      ['DELETE', `${base}/items`, { expectedCount: 2 }],
    ] as const) {
      const refused = await h.api(viewer, attempt[0], attempt[1], attempt[2]);
      expect(refused.status).toBe(403);
    }

    const editorUpdated = await h.api(
      editor,
      'PATCH',
      `${base}/items/${ownerItem.id}`,
      { content: `${matterProbe} updated` },
    );
    expect(editorUpdated.status).toBe(200);
    const provenance = await h.pools.migrator.query(
      `SELECT source,created_by,updated_by FROM app.memory_items
       WHERE org_id=$1 AND id=$2`,
      [team.id, ownerItem.id],
    );
    expect(provenance.rows).toEqual([
      {
        source: 'manual',
        created_by: owner.userId,
        updated_by: editor.userId,
      },
    ]);
    const editorDeleted = await h.api(
      editor,
      'DELETE',
      `${base}/items/${editorItem.id}`,
    );
    expect(editorDeleted.status).toBe(204);

    // A member of the organization with no project role receives the exact
    // same 404 error payload shape as a nonexistent matter.
    const ghost = `/api/projects/${randomUUID()}/memory`;
    const realHidden = await h.api(member, 'GET', base);
    const ghostHidden = await h.api(member, 'GET', ghost);
    expect(realHidden.status).toBe(404);
    expect(ghostHidden.status).toBe(404);
    expect(realHidden.json.error).toEqual(ghostHidden.json.error);
    const hiddenWrite = await h.api(member, 'POST', `${base}/items`, {
      content: '',
    });
    expect(hiddenWrite.status).toBe(404);

    // A project-specific deny wall turns a previous viewer into an
    // indistinguishable not-found result, before body validation.
    await h.pools.migrator.query(
      `INSERT INTO app.project_denies(org_id,project_id,user_id,set_by_user_id)
       VALUES ($1,$2,$3,$4)`,
      [team.id, projectId, viewer.userId, owner.userId],
    );
    const walled = await h.api(viewer, 'GET', base);
    const walledGhost = await h.api(viewer, 'GET', ghost);
    expect(walled.status).toBe(404);
    expect(walled.json.error).toEqual(walledGhost.json.error);
    const walledWrite = await h.api(viewer, 'POST', `${base}/items`, {
      content: '',
    });
    expect(walledWrite.status).toBe(404);
    const malformedWalledItem = await h.api(
      viewer,
      'PATCH',
      `${base}/items/not-a-uuid`,
      { content: '' },
    );
    expect(malformedWalledItem.status).toBe(404);

    const settings = await h.api(owner, 'PATCH', `${base}/settings`, {
      enabled: false,
    });
    expect(settings.status).toBe(200);
    expect(settings.json).toEqual({ enabled: false });
    const cleared = await h.api(owner, 'DELETE', `${base}/items`, {
      expectedCount: 1,
    });
    expect(cleared.status).toBe(204);
    const finalState = MemoryScopeStateSchema.parse(
      (await h.api(owner, 'GET', base)).json,
    );
    expect(finalState).toMatchObject({
      count: 0,
      enabled: false,
      canEdit: true,
    });

    const rows = await h.memoryAuditRows(team.id);
    const types = rows.map((row) => row.type);
    for (const type of [
      'memory.item_created.v1',
      'memory.item_updated.v1',
      'memory.item_deleted.v1',
      'memory.scope_cleared.v1',
      'memory.scope_toggled.v1',
    ])
      expect(types).toContain(type);
    for (const row of rows)
      expect(row.metadata).toMatchObject({ scope: 'project', projectId });
    const clear = rows.find((row) => row.type === 'memory.scope_cleared.v1');
    expect(clear?.metadata.count).toBe(1);
    expectZeroK1Audit(rows, [matterProbe]);
  } finally {
    await h.close();
  }
});

test('PostgreSQL audit validator admits memory fact shapes and structurally rejects content keys', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const orgId = randomUUID();
    const actorUserId = randomUUID();
    const projectId = randomUUID();
    const insert = (
      type: string,
      outcome: string,
      actor: string | null,
      metadata: Record<string, unknown>,
    ) =>
      pools.migrator.query(
        `INSERT INTO ops.audit_events
         (event_id,version,type,occurred_at,outcome,actor_user_id,org_id,metadata)
         VALUES($1,1,$2,clock_timestamp(),$3,$4,$5,$6::jsonb)`,
        [randomUUID(), type, outcome, actor, orgId, JSON.stringify(metadata)],
      );
    await insert('memory.item_created.v1', 'success', actorUserId, {
      scope: 'project',
      projectId,
      itemId: randomUUID(),
      source: 'ai_proposed',
    });
    await insert('memory.proposal_rejected.v1', 'success', actorUserId, {
      scope: 'project',
      projectId,
      runId: randomUUID(),
      operationId: randomUUID(),
      operation: 'update',
      targetItemId: randomUUID(),
    });
    await insert('memory.proposal_expired.v1', 'failure', null, {
      scope: 'user',
      runId: randomUUID(),
      operationId: randomUUID(),
      operation: 'add',
    });
    for (const metadata of [
      {
        scope: 'user',
        itemId: randomUUID(),
        source: 'manual',
        content: 'synthetic memory probe',
      },
      {
        scope: 'user',
        itemId: randomUUID(),
        source: 'manual',
        previousContent: 'synthetic memory probe',
      },
      {
        scope: 'user',
        itemId: randomUUID(),
        source: 'manual',
        reason: 'synthetic memory probe',
      },
    ])
      await expect(
        insert('memory.item_created.v1', 'success', actorUserId, metadata),
      ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pools.close();
  }
});
