import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { beginTestSession } from '../../src/infrastructure/db/testing/provision.js';
import { WorkflowsService } from '../../src/modules/workflows/workflows.service.js';

const orgId = randomUUID();
const userId = randomUUID();
const targetId = randomUUID();
const workflowId = randomUUID();
const ctx = { orgId, userId, role: 'owner' as const };
const row = {
  id: workflowId,
  scope: 'organization' as const,
  visibility: 'private' as const,
  createdBy: userId,
  slug: 'share-me',
  title: 'Share me',
  description: null,
  instructions: 'steps',
  practiceArea: null,
  jurisdictions: [],
  language: null,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
};
const share = {
  userId: targetId,
  email: 'dewi@example.test',
  displayName: 'Dewi Lestari',
  role: 'editor' as const,
  createdAt: '2026-12-19T00:00:00.000Z',
};

function harness(repository: Record<string, unknown>) {
  const client = {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  };
  const tx = beginTestSession(
    client as never,
    { orgId, userId } as never,
    {} as never,
  );
  const database = {
    withTenant: async (
      _scope: unknown,
      work: (tx: unknown) => Promise<unknown>,
    ) => work(tx),
  };
  const service = new WorkflowsService(database as never, repository as never);
  return { service, repository, client };
}

function ownerRepository(overrides: Record<string, unknown> = {}) {
  return {
    workflowAccess: vi.fn(async () => 'owner'),
    byId: vi.fn(async () => row),
    isMember: vi.fn(async () => true),
    upsertShare: vi.fn(async () => undefined),
    deleteShare: vi.fn(async () => true),
    shares: vi.fn(async () => [share]),
    update: vi.fn(async (_tx: unknown, _id: string, patch: object) => ({
      ...row,
      ...(patch as object),
    })),
    ...overrides,
  };
}

describe('workflow per-member share extensions', () => {
  it('grants or updates one member and returns the server share list', async () => {
    const repository = ownerRepository();
    const { service } = harness(repository);
    const result = await service.upsertShare(ctx, workflowId, targetId, {
      role: 'editor',
    });
    expect(repository.upsertShare).toHaveBeenCalledWith(
      expect.anything(),
      workflowId,
      targetId,
      'editor',
    );
    expect(result).toEqual({ visibility: 'private', shares: [share] });
  });

  it('rejects a non-member target as a conflict without writing', async () => {
    const repository = ownerRepository({
      isMember: vi.fn(async () => false),
    });
    const { service } = harness(repository);
    await expect(
      service.upsertShare(ctx, workflowId, targetId, { role: 'viewer' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(repository.upsertShare).not.toHaveBeenCalled();
  });

  it('returns 404 when revoking a share that no longer exists', async () => {
    const repository = ownerRepository({
      deleteShare: vi.fn(async () => false),
    });
    const { service } = harness(repository);
    await expect(
      service.deleteShare(ctx, workflowId, targetId),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('rejects organization visibility on a personal workflow with 400', async () => {
    const repository = ownerRepository({
      byId: vi.fn(async () => ({ ...row, scope: 'personal' as const })),
    });
    const { service } = harness(repository);
    await expect(
      service.setVisibility(ctx, workflowId, { visibility: 'organization' }),
    ).rejects.toMatchObject({ status: 400 });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('changes visibility through the framework row update and returns server truth', async () => {
    const repository = ownerRepository();
    const { service } = harness(repository);
    const result = await service.setVisibility(ctx, workflowId, {
      visibility: 'organization',
    });
    expect(repository.update).toHaveBeenCalledWith(
      expect.anything(),
      workflowId,
      { visibility: 'organization' },
    );
    expect(result).toEqual({ visibility: 'organization', shares: [share] });
  });
});
