import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  projectDeny,
  projectMemberRemove,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { IdentityError } from '../../src/modules/identity-access/index.js';
import { TabularReviewAccessService } from '../../src/modules/tabular-review/index.js';

// F13 task 3: one central access resolver owns the authorization matrix used
// by REST, SSE, chat, export, and worker re-verification. Missing, cross-tenant,
// unshared, revoked, and ethical-wall-denied reviews collapse to the same 404
// shape so existence and metadata do not leak.

type Pools = ReturnType<typeof createPlatformPools>;

function databaseFor(services: { appUrl: string }) {
  return new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
}

async function seedReview(
  pools: Pools,
  scenario: ProjectScenario,
  input: { standalone?: boolean; creator?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.tabular_reviews
       (org_id,id,matter_id,created_by_user_id,name)
     VALUES ($1,$2,$3,$4,'Synthetic review')`,
    [
      scenario.orgId,
      id,
      input.standalone ? null : scenario.projectId,
      input.creator ?? scenario.users.owner,
    ],
  );
  return id;
}

function ctx(scenario: ProjectScenario, userId: string) {
  return { orgId: scenario.orgId, userId, role: 'member' as const };
}

function errorShape(error: unknown) {
  expect(error).toBeInstanceOf(IdentityError);
  const identity = error as IdentityError;
  return {
    code: identity.code,
    status: identity.status,
    message: identity.message,
  };
}

test('matter access resolves owner/editor/viewer capabilities and keeps viewer chat read-only', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = databaseFor(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const access = new TabularReviewAccessService(database);
    const owner = await access.requireRead(
      ctx(scenario, scenario.users.owner),
      reviewId,
    );
    expect(owner).toMatchObject({
      role: 'owner',
      canEdit: true,
      canRun: true,
      canManageShares: true,
      canExport: true,
      canReadChat: true,
      canSendChat: true,
    });
    const editor = await access.requireRead(
      ctx(scenario, scenario.users.editor),
      reviewId,
    );
    expect(editor).toMatchObject({
      role: 'editor',
      canEdit: true,
      canRun: true,
      canManageShares: false,
      canSendChat: true,
    });
    const viewer = await access.requireRead(
      ctx(scenario, scenario.users.viewer),
      reviewId,
    );
    expect(viewer).toMatchObject({
      role: 'viewer',
      canEdit: false,
      canRun: false,
      canManageShares: false,
      canExport: true,
      canReadChat: true,
      canSendChat: false,
    });
    await expect(
      access.requireCapability(
        ctx(scenario, scenario.users.viewer),
        reviewId,
        'sendChat',
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN', status: 403 });
  } finally {
    await database.close();
    await pools.close();
  }
});

test('standalone access is creator/share only and share revocation closes access', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = databaseFor(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario, {
      standalone: true,
      creator: scenario.users.member,
    });
    const access = new TabularReviewAccessService(database);
    await expect(
      access.resolve(ctx(scenario, scenario.users.admin), reviewId),
    ).resolves.toBeNull();
    await pools.migrator.query(
      `INSERT INTO app.tabular_review_shares
         (org_id,review_id,user_id,role,granted_by_user_id)
       VALUES ($1,$2,$3,'editor',$4)`,
      [scenario.orgId, reviewId, scenario.users.editor, scenario.users.member],
    );
    await expect(
      access.requireRead(ctx(scenario, scenario.users.editor), reviewId),
    ).resolves.toMatchObject({
      role: 'editor',
      canEdit: true,
      canSendChat: true,
    });
    await pools.migrator.query(
      'DELETE FROM app.tabular_review_shares WHERE org_id=$1 AND review_id=$2 AND user_id=$3',
      [scenario.orgId, reviewId, scenario.users.editor],
    );
    await expect(
      access.resolve(ctx(scenario, scenario.users.editor), reviewId),
    ).resolves.toBeNull();
  } finally {
    await database.close();
    await pools.close();
  }
});

test('nonmember, cross-tenant, ethical-wall, revoked-matter, revoked-share, and missing reviews use one 404 shape', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = databaseFor(services);
  try {
    const scenario = await createProjectScenario(pools);
    const foreign = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const access = new TabularReviewAccessService(database);
    const missing = await access
      .requireRead(ctx(scenario, scenario.users.owner), randomUUID())
      .then(
        () => null,
        (error) => errorShape(error),
      );
    const denials: unknown[] = [];
    for (const userId of [scenario.users.member, scenario.users.outsider]) {
      denials.push(
        await access.requireRead(ctx(scenario, userId), reviewId).then(
          () => null,
          (error) => errorShape(error),
        ),
      );
    }
    denials.push(
      await access
        .requireRead(ctx(foreign, foreign.users.owner), reviewId)
        .then(
          () => null,
          (error) => errorShape(error),
        ),
    );
    await projectDeny(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.editor,
      setByUserId: scenario.users.owner,
    });
    denials.push(
      await access
        .requireRead(ctx(scenario, scenario.users.editor), reviewId)
        .then(
          () => null,
          (error) => errorShape(error),
        ),
    );
    await projectMemberRemove(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.viewer,
    });
    denials.push(
      await access
        .requireRead(ctx(scenario, scenario.users.viewer), reviewId)
        .then(
          () => null,
          (error) => errorShape(error),
        ),
    );
    for (const denial of denials) expect(denial).toEqual(missing);
    expect(missing).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  } finally {
    await database.close();
    await pools.close();
  }
});

test('the same resolver is available inside caller-managed tenant transactions for worker and streaming seams', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = databaseFor(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const access = new TabularReviewAccessService(database);
    const resolved = await database.withTenant(
      ctx(scenario, scenario.users.viewer),
      (tx) => access.resolveInSession(tx, reviewId),
    );
    expect(resolved).toMatchObject({ role: 'viewer', canSendChat: false });
  } finally {
    await database.close();
    await pools.close();
  }
});
