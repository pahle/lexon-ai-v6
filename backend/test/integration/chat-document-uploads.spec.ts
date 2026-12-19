import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createTestApi } from '../setup/test-api.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import {
  AiRunRepository,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';

const password = 'Chat-uploads-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 composer upload\n'));
const sha256 = createHash('sha256').update(pdfBytes).digest('hex');

function manifestFile(name = 'composer-contract.pdf') {
  return {
    fileId: randomUUID(),
    name,
    mediaType: 'application/pdf',
    sizeBytes: pdfBytes.byteLength,
    sha256,
    duplicateAction: 'keep_both',
  };
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-chat-uploads-${randomUUID()}.json`,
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
  const jsonHeaders = (cookieHeaders: Headers) => {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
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
  async function scenario() {
    const owner = await signIn('Composer upload owner');
    const outsider = await signIn('Composer upload outsider');
    const team = await organizations.seedTeam([owner.userId, outsider.userId]);
    await activate(owner, team.id);
    await activate(outsider, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Composer upload matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    return { owner, outsider, team, projectId: project.id };
  }
  async function createMatterSession(actor: { cookieHeaders: Headers }, projectId: string) {
    const response = await fetch(
      `${origin}/api/projects/${projectId}/upload-sessions`,
      {
        method: 'POST',
        headers: jsonHeaders(actor.cookieHeaders),
        body: JSON.stringify({ files: [manifestFile()] }),
      },
    );
    if (response.status !== 201)
      throw new Error(`Matter upload fixture failed: HTTP ${response.status}`);
    return (await response.json()) as {
      id: string;
      files: { id: string; name: string; mediaType: string }[];
    };
  }
  async function createPersonalSession(actor: { cookieHeaders: Headers }) {
    const response = await fetch(
      `${origin}/api/library/personal/files/upload-sessions`,
      {
        method: 'POST',
        headers: jsonHeaders(actor.cookieHeaders),
        body: JSON.stringify({ files: [manifestFile('standalone-upload.pdf')] }),
      },
    );
    if (response.status !== 201)
      throw new Error(`Library upload fixture failed: HTTP ${response.status}`);
    return (await response.json()) as {
      id: string;
      files: { id: string; name: string; mediaType: string }[];
    };
  }
  return {
    origin,
    pools,
    scenario,
    jsonHeaders,
    createMatterSession,
    createPersonalSession,
    database: app.get(TenantDatabase),
    async close() {
      await app.close();
      await pools.close();
    },
  };
}

function reference(session: {
  id: string;
  files: { id: string; name: string; mediaType: string }[];
}) {
  return {
    uploadSessionId: session.id,
    fileId: session.files[0]!.id,
    displayName: session.files[0]!.name,
    mediaType: session.files[0]!.mediaType,
    state: 'uploading',
  };
}

async function resolvedConfig(
  pools: ReturnType<typeof createPlatformPools>,
  orgId: string,
  runId: string,
) {
  const result = await pools.migrator.query<{ resolved_config: unknown }>(
    'SELECT resolved_config FROM app.ai_runs WHERE org_id=$1 AND id=$2',
    [orgId, runId],
  );
  return result.rows[0]?.resolved_config as Record<string, unknown> | undefined;
}

test('create accepts a matter composer upload reference and stores only canonical server-resolved ids in run input', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const session = await api.createMatterSession(owner, projectId);
    const input = {
      chatId: randomUUID(),
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      projectId,
      text: 'What does this uploaded contract say?',
      effort: 'high',
      documentUploads: [reference(session)],
    };
    const response = await fetch(`${api.origin}/api/chats`, {
      method: 'POST',
      headers: api.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(201);
    const mutation = (await response.json()) as { runId: string };
    const config = await resolvedConfig(api.pools, team.id, mutation.runId);
    expect(config?.documentUploads).toEqual([
      {
        uploadSessionId: session.id,
        fileId: session.files[0]!.id,
        displayName: 'composer-contract.pdf',
        mediaType: 'application/pdf',
        state: 'uploading',
      },
    ]);
    expect(JSON.stringify(config?.documentUploads)).not.toContain('quarantine');
  } finally {
    await api.close();
  }
});

test('send accepts a standalone personal-library root upload reference after server validation', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    const initial = {
      chatId: randomUUID(),
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Initial standalone question',
      effort: 'high',
    };
    const created = await fetch(`${api.origin}/api/chats`, {
      method: 'POST',
      headers: api.jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify(initial),
    });
    expect(created.status).toBe(201);
    const first = (await created.json()) as {
      runId: string;
      assistantMessageId: string;
    };
    const tenant = { orgId: team.id, userId: owner.userId };
    const transitioned = await api.database.withTenant(tenant, (tx) =>
      new AiRunRepository().transition(tx, {
        runId: first.runId,
        expectedVersion: 1,
        from: 'queued',
        to: 'completed',
        finalizeOutput: true,
      }),
    );
    expect(transitioned).toBe(true);
    const session = await api.createPersonalSession(owner);
    const send = {
      userMessageId: randomUUID(),
      parentMessageId: first.assistantMessageId,
      text: 'Please read the attached draft.',
      effort: 'high',
      documentUploads: [reference(session)],
    };
    const response = await fetch(
      `${api.origin}/api/chats/${initial.chatId}/messages`,
      {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify(send),
      },
    );
    expect(response.status).toBe(201);
    const mutation = (await response.json()) as { runId: string };
    const config = await resolvedConfig(api.pools, team.id, mutation.runId);
    expect(config?.documentUploads).toEqual([
      {
        uploadSessionId: session.id,
        fileId: session.files[0]!.id,
        displayName: 'standalone-upload.pdf',
        mediaType: 'application/pdf',
        state: 'uploading',
      },
    ]);
  } finally {
    await api.close();
  }
});

test('wrong container, missing session, missing file, and another user’s session are one uniform validation failure', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, outsider, projectId } = await api.scenario();
    const matterSession = await api.createMatterSession(owner, projectId);
    const personalSession = await api.createPersonalSession(owner);
    const base = {
      chatId: randomUUID(),
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      projectId,
      text: 'Read this upload',
      effort: 'high',
    };
    const post = async (uploads: unknown[]) =>
      fetch(`${api.origin}/api/chats`, {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({
          ...base,
          chatId: randomUUID(),
          userMessageId: randomUUID(),
          requestId: randomUUID(),
          documentUploads: uploads,
        }),
      });
    const cases = [
      [reference(personalSession)],
      [{ ...reference(matterSession), uploadSessionId: randomUUID() }],
      [{ ...reference(matterSession), fileId: randomUUID() }],
    ];
    for (const uploads of cases) {
      const response = await post(uploads);
      expect(response.status).toBe(422);
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    }
    const outsiderReference = await fetch(`${api.origin}/api/chats`, {
      method: 'POST',
      headers: api.jsonHeaders(outsider.cookieHeaders),
      body: JSON.stringify({
        ...base,
        projectId: undefined,
        chatId: randomUUID(),
        userMessageId: randomUUID(),
        requestId: randomUUID(),
        documentUploads: [reference(personalSession)],
      }),
    });
    expect(outsiderReference.status).toBe(422);
  } finally {
    await api.close();
  }
});

test('composer upload input rejects object keys and a ninth reference before resolution', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, projectId } = await api.scenario();
    const session = await api.createMatterSession(owner, projectId);
    const base = {
      chatId: randomUUID(),
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      projectId,
      text: 'Read this upload',
      effort: 'high',
    };
    const post = (documentUploads: unknown[]) =>
      fetch(`${api.origin}/api/chats`, {
        method: 'POST',
        headers: api.jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ ...base, documentUploads }),
      });
    const withKey = await post([
      { ...reference(session), objectKey: 'quarantine/leak' },
    ]);
    expect(withKey.status).toBe(400);
    const tooMany = await post(
      Array.from({ length: 9 }, () => reference(session)),
    );
    expect(tooMany.status).toBe(400);
  } finally {
    await api.close();
  }
});
