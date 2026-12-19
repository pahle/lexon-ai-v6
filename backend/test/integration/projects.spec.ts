import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import type { FileServices } from '../setup/provided-context.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { projectDeny } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import {
  ChatDetailSchema,
  ProjectPageSchema,
  ProjectSummarySchema,
} from '@lexon/contracts';

// F6 task 5: Matters CRUD + instructions over the 0043 access model —
// owner/editor/viewer roles gate writes, and every read path returns the
// identical 404 for nonexistent, non-member and denied targets.

const password = 'Projects-crud-42!';

const jsonHeaders = (cookieHeaders: Headers) => {
  const headers = new Headers(cookieHeaders);
  headers.set('content-type', 'application/json');
  // The request policy refuses cookie-authenticated writes without the
  // configured public origin (CSRF).
  headers.set('origin', 'http://localhost:3000');
  return headers;
};

async function boot(services: FileServices) {
  const env = createAuthEnvironment(services, '/tmp/lexon-projects.json');
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  return { app, origin, env };
}

async function activate(
  proof: Awaited<ReturnType<typeof createAuthFixture>>,
  user: { cookieHeaders: Headers },
  orgId: string,
) {
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  await security.identity(user.cookieHeaders, (identity) =>
    switching.select(identity, orgId),
  );
}

test('project create, list, detail, settings and instructions honor the access matrix', async ({
  services,
}) => {
  const { app, origin, env } = await boot(services);
  const proof = await createAuthFixture(services, {
    secret: env.AUTH_SECRET,
  });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  try {
    const signIn = (name: string) =>
      proof.signIn({
        body: { name, email: `${randomUUID()}@example.test`, password },
      });
    const [owner, editor, member, outsider] = await Promise.all([
      signIn('Owner'),
      signIn('Editor'),
      signIn('Member'),
      signIn('Outsider'),
    ]);
    const team = await organizations.seedTeam([
      owner.userId,
      editor.userId,
      member.userId,
    ]);
    for (const user of [owner, editor, member])
      await activate(proof, user, team.id);

    const create = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({
        name: 'Acme v. Globex',
        matterNumber: 'M-2026-01',
        practiceArea: 'litigation',
      }),
    });
    if (create.status !== 201)
      console.log('CREATE-ERR', await create.clone().text());
    expect(create.status).toBe(201);
    const created = ProjectSummarySchema.parse(await create.json());
    expect(created).toMatchObject({
      name: 'Acme v. Globex',
      matterNumber: 'M-2026-01',
      practiceArea: 'litigation',
      myRole: 'owner',
      memberCount: 0,
      chatCount: 0,
    });
    expect(created.owner.userId).toBe(owner.userId);

    // The project lives under the caller's active org: member management
    // and denies target users of the same organization.
    const addEditor = await fetch(
      `${origin}/api/projects/${created.id}/members`,
      {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ userId: editor.userId, role: 'editor' }),
      },
    );
    expect(addEditor.status).toBe(201);

    const list = await fetch(`${origin}/api/projects?sort=activity&limit=5`, {
      headers: owner.cookieHeaders,
    });
    expect(list.status).toBe(200);
    const page = ProjectPageSchema.parse(await list.json());
    expect(page.items.map((item) => item.id)).toContain(created.id);
    expect(
      page.pageInfo.nextCursor === null ||
        typeof page.pageInfo.nextCursor === 'string',
    ).toBe(true);

    const detail = await fetch(`${origin}/api/projects/${created.id}`, {
      headers: editor.cookieHeaders,
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.instructions).toBeNull();
    expect(detailBody.myRole).toBe('editor');

    // Editor may write instructions; viewer may not; non-member 404s.
    const instructions = await fetch(
      `${origin}/api/projects/${created.id}/instructions`,
      {
        method: 'PATCH',
        headers: jsonHeaders(editor.cookieHeaders),
        body: JSON.stringify({ instructions: 'Serve within 30 days.' }),
      },
    );
    expect(instructions.status).toBe(200);

    const detailAfter = await fetch(`${origin}/api/projects/${created.id}`, {
      headers: owner.cookieHeaders,
    });
    expect((await detailAfter.json()).instructions).toBe(
      'Serve within 30 days.',
    );

    const memberInstructions = await fetch(
      `${origin}/api/projects/${created.id}/instructions`,
      {
        method: 'PATCH',
        headers: jsonHeaders(member.cookieHeaders),
        body: JSON.stringify({ instructions: 'nope' }),
      },
    );
    expect(memberInstructions.status).toBe(404);

    const outsiderDetail = await fetch(`${origin}/api/projects/${created.id}`, {
      headers: outsider.cookieHeaders,
    });
    expect(outsiderDetail.status).toBe(404);
    const ghostDetail = await fetch(`${origin}/api/projects/${randomUUID()}`, {
      headers: outsider.cookieHeaders,
    });
    expect(ghostDetail.status).toBe(404);

    // Settings: owner only; editor gets 403, non-member gets the same 404.
    const editorSettings = await fetch(`${origin}/api/projects/${created.id}`, {
      method: 'PATCH',
      headers: jsonHeaders(editor.cookieHeaders),
      body: JSON.stringify({ matterNumber: 'M-2026-02' }),
    });
    expect(editorSettings.status).toBe(403);
    const ownerSettings = await fetch(`${origin}/api/projects/${created.id}`, {
      method: 'PATCH',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ matterNumber: 'M-2026-02' }),
    });
    expect(ownerSettings.status).toBe(200);
    expect((await ownerSettings.json()).matterNumber).toBe('M-2026-02');
  } finally {
    await proof.close();
    await organizations.close();
    await pools.close();
    await app.close();
  }
});

test('denied members get the identical 404 on every project read route', async ({
  services,
}) => {
  const { app, origin, env } = await boot(services);
  const proof = await createAuthFixture(services, {
    secret: env.AUTH_SECRET,
  });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  try {
    const signIn = (name: string) =>
      proof.signIn({
        body: { name, email: `${randomUUID()}@example.test`, password },
      });
    const [owner, member] = await Promise.all([
      signIn('Owner'),
      signIn('Member'),
    ]);
    const team = await organizations.seedTeam([owner.userId, member.userId]);
    for (const user of [owner, member]) await activate(proof, user, team.id);
    const create = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Walled matter' }),
    });
    const project = (await create.json()) as { id: string };
    const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ userId: member.userId, role: 'viewer' }),
    });
    expect(add.status).toBe(201);
    // Member can read until the deny lands.
    expect(
      (
        await fetch(`${origin}/api/projects/${project.id}`, {
          headers: member.cookieHeaders,
        })
      ).status,
    ).toBe(200);
    await projectDeny(pools.migrator, {
      orgId: team.id,
      projectId: project.id,
      userId: member.userId,
      setByUserId: owner.userId,
    });
    const paths = [
      `/api/projects/${project.id}`,
      `/api/projects/${project.id}/chats`,
      `/api/projects/${project.id}/members`,
      `/api/projects/${project.id}/instructions`,
    ];
    for (const path of paths) {
      const read = await fetch(`${origin}${path}`, {
        headers: member.cookieHeaders,
      });
      const write = await fetch(`${origin}${path}`, {
        method: 'PATCH',
        headers: jsonHeaders(member.cookieHeaders),
        body: JSON.stringify({}),
      });
      expect(read.status).toBe(404);
      expect(write.status).toBe(404);
    }
    // Nonexistent project returns the same 404 byte-shape.
    const ghost = await fetch(`${origin}/api/projects/${randomUUID()}`, {
      headers: member.cookieHeaders,
    });
    expect(ghost.status).toBe(404);
    const deniedBody = (await (
      await fetch(`${origin}/api/projects/${project.id}`, {
        headers: member.cookieHeaders,
      })
    ).json()) as Record<string, unknown>;
    const ghostBody = (await ghost.json()) as Record<string, unknown>;
    // Identical 404 shape — only the per-request id may differ.
    expect({ ...deniedBody, requestId: '' }).toEqual({
      ...ghostBody,
      requestId: '',
    });
  } finally {
    await proof.close();
    await organizations.close();
    await pools.close();
    await app.close();
  }
});

// POST /chats with projectId binds the materialized chat to the project
// (F6 §4.3: the create-request INSERT gate admits owner/editor only).
test('a chat created with projectId binds to the project; a viewer cannot bind', async ({
  services,
}) => {
  const { app, origin, env } = await boot(services);
  const proof = await createAuthFixture(services, {
    secret: env.AUTH_SECRET,
  });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  try {
    const signIn = (name: string) =>
      proof.signIn({
        body: { name, email: `${randomUUID()}@example.test`, password },
      });
    const [owner, viewer] = await Promise.all([
      signIn('Owner'),
      signIn('Viewer'),
    ]);
    const team = await organizations.seedTeam([owner.userId, viewer.userId]);
    for (const user of [owner, viewer]) await activate(proof, user, team.id);
    const create = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Bound chats' }),
    });
    expect(create.status).toBe(201);
    const project = (await create.json()) as { id: string };
    const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ userId: viewer.userId, role: 'viewer' }),
    });
    expect(add.status).toBe(201);

    const ownedChatId = randomUUID();
    const owned = await fetch(`${origin}/api/chats`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({
        chatId: ownedChatId,
        userMessageId: randomUUID(),
        requestId: randomUUID(),
        text: 'bound chat',
        effort: 'high',
        projectId: project.id,
      }),
    });
    expect(owned.status).toBe(201);
    const mutation = (await owned.json()) as { runId: string };
    // The first run of a project-bound chat runs the project-chat profile so
    // the project context provider is selected (F6 §9).
    const runProfile = await pools.migrator.query<{
      profile_id: string;
    }>('SELECT profile_id FROM app.ai_runs WHERE id=$1', [mutation.runId]);
    expect(runProfile.rows[0]?.profile_id).toBe('project-chat');
    const chats = await fetch(`${origin}/api/projects/${project.id}/chats`, {
      headers: owner.cookieHeaders,
    });
    expect(chats.status).toBe(200);
    const bound = (
      (await chats.json()) as {
        items: { id: string; ownerUserId: string; ownerName?: string }[];
      }
    ).items;
    expect(bound.map((chat) => chat.id)).toContain(ownedChatId);
    // r18 Chats-table Owner column: each row carries the owner id and the
    // resolved name.
    const boundRow = bound.find((chat) => chat.id === ownedChatId);
    expect(boundRow?.ownerUserId).toBe(owner.userId);
    expect(boundRow?.ownerName).toBe('Owner');

    // The owner reads their own chat as 'owner': the detail still carries
    // projectId/projectName so the shell can render the matter chip.
    const ownerRead = await fetch(`${origin}/api/chats/${ownedChatId}`, {
      headers: owner.cookieHeaders,
    });
    expect(ownerRead.status).toBe(200);
    const ownerTree = ChatDetailSchema.parse(await ownerRead.json());
    expect(ownerTree.access).toBe('owner');
    expect(ownerTree.projectId).toBe(project.id);
    expect(ownerTree.projectName).toBe('Bound chats');
    expect(ownerTree.ownerName).toBeUndefined();

    // A project member reads the chat as a reader: the detail carries the
    // owner's name and the project name for the read-only bar labels.
    const viewerRead = await fetch(`${origin}/api/chats/${ownedChatId}`, {
      headers: viewer.cookieHeaders,
    });
    expect(viewerRead.status).toBe(200);
    const viewerTree = ChatDetailSchema.parse(await viewerRead.json());
    expect(viewerTree.access).toBe('reader');
    expect(viewerTree.ownerName).toBe('Owner');
    expect(viewerTree.projectName).toBe('Bound chats');
    expect(viewerTree.projectId).toBe(project.id);

    // A member who lacks owner/editor standing is refused with 403.
    const foreignChatId = randomUUID();
    const refused = await fetch(`${origin}/api/chats`, {
      method: 'POST',
      headers: jsonHeaders(viewer.cookieHeaders),
      body: JSON.stringify({
        chatId: foreignChatId,
        userMessageId: randomUUID(),
        requestId: randomUUID(),
        text: 'viewers cannot bind',
        effort: 'high',
        projectId: project.id,
      }),
    });
    expect(refused.status).toBe(403);
    const after = await fetch(`${origin}/api/projects/${project.id}/chats`, {
      headers: owner.cookieHeaders,
    });
    const boundAfter = ((await after.json()) as { items: { id: string }[] })
      .items;
    expect(boundAfter.map((chat) => chat.id)).not.toContain(foreignChatId);

    // A denied member and an absent project get the identical 404.
    await projectDeny(pools.migrator, {
      orgId: team.id,
      projectId: project.id,
      userId: viewer.userId,
      setByUserId: owner.userId,
    });
    for (const target of [project.id, randomUUID()]) {
      const denied = await fetch(`${origin}/api/chats`, {
        method: 'POST',
        headers: jsonHeaders(viewer.cookieHeaders),
        body: JSON.stringify({
          chatId: randomUUID(),
          userMessageId: randomUUID(),
          requestId: randomUUID(),
          text: 'denied or absent project',
          effort: 'high',
          projectId: target,
        }),
      });
      expect(denied.status).toBe(404);
    }
  } finally {
    await pools.close();
    await proof.close();
    await organizations.close();
    await app.close();
  }
});

test('project create is idempotent on the client-generated project id', async ({
  services,
}) => {
  const { app, origin, env } = await boot(services);
  const proof = await createAuthFixture(services, {
    secret: env.AUTH_SECRET,
  });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  try {
    const signIn = (name: string) =>
      proof.signIn({
        body: { name, email: `${randomUUID()}@example.test`, password },
      });
    const [owner, teammate, otherOwner] = await Promise.all([
      signIn('Owner'),
      signIn('Teammate'),
      signIn('Other owner'),
    ]);
    const team = await organizations.seedTeam([owner.userId, teammate.userId]);
    const otherTeam = await organizations.seedTeam([otherOwner.userId]);
    await activate(proof, owner, team.id);
    await activate(proof, teammate, team.id);
    await activate(proof, otherOwner, otherTeam.id);
    const projectId = randomUUID();
    const input = {
      id: projectId,
      name: 'Acme v. Globex',
      matterNumber: 'M-2026-01',
      practiceArea: 'litigation',
    };
    const create = () =>
      fetch(`${origin}/api/projects`, {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify(input),
      });
    const [first, second] = await Promise.all([create(), create()]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstBody = ProjectSummarySchema.parse(await first.json());
    const secondBody = ProjectSummarySchema.parse(await second.json());
    expect(secondBody).toEqual(firstBody);
    expect(firstBody.id).toBe(projectId);
    const sequentialReplay = await create();
    expect(sequentialReplay.status).toBe(201);
    expect(ProjectSummarySchema.parse(await sequentialReplay.json())).toEqual(
      firstBody,
    );

    const list = await fetch(`${origin}/api/projects`, {
      headers: owner.cookieHeaders,
    });
    const page = ProjectPageSchema.parse(await list.json());
    expect(page.items.filter((item) => item.id === projectId)).toHaveLength(1);

    const stored = await pools.migrator.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM app.projects WHERE id=$1',
      [projectId],
    );
    expect(stored.rows[0]?.count).toBe('1');
    const audits = await pools.migrator.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ops.audit_events
       WHERE type='project.created.v1' AND metadata->>'projectId'=$1`,
      [projectId],
    );
    expect(audits.rows[0]?.count).toBe('1');

    const changed = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ ...input, name: 'A different matter' }),
    });
    expect(changed.status).toBe(409);
    for (const user of [teammate, otherOwner]) {
      const crossPrincipal = await fetch(`${origin}/api/projects`, {
        method: 'POST',
        headers: jsonHeaders(user.cookieHeaders),
        body: JSON.stringify(input),
      });
      expect(crossPrincipal.status).toBe(409);
      const text = await crossPrincipal.text();
      expect(text).not.toContain(projectId);
      expect(text).not.toContain('Acme v. Globex');
    }
  } finally {
    await pools.close();
    await proof.close();
    await organizations.close();
    await app.close();
  }
});
