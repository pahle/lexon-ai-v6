import { describe, expect, it } from 'vitest';
import { FeatureSettingsService } from '../../src/modules/webresearch/feature-settings.service.js';

// Harness: the service's withTenant indirection is collapsed — the repository
// double captures the SQL intent without a database.
function harness(rows: Record<string, boolean>, configured: boolean) {
  const service = new FeatureSettingsService(null as never, configured);
  const store = { ...rows };
  const repo = {
    enabled: async (_tx: unknown, feature: string) => store[feature] ?? null,
    setEnabled: async (_tx: unknown, feature: string, enabled: boolean) => {
      store[feature] = enabled;
      return { enabled };
    },
  };
  (service as never as { repository: unknown }).repository = repo;
  (service as never as { database: unknown }).database = {
    withTenant: async (_ctx: unknown, fn: (tx: null) => Promise<unknown>) =>
      fn(null),
  };
  return { service, store };
}

const ctx = { orgId: 'o1', userId: 'u1' } as never;

describe('FeatureSettingsService', () => {
  it('defaults OFF when no row exists — never enabled by accident', async () => {
    const { service } = harness({}, true);
    const state = await service.state(ctx, 'web_research');
    expect(state).toEqual({ enabled: false, available: true });
  });
  it('available is false when the deployment has no provider key', async () => {
    const { service } = harness({}, false);
    const state = await service.state(ctx, 'web_research');
    expect(state.available).toBe(false);
  });
  it('enable then read round-trips through the repository', async () => {
    const { service } = harness({}, true);
    await service.update(ctx, 'web_research', { enabled: true });
    const state = await service.state(ctx, 'web_research');
    expect(state.enabled).toBe(true);
  });
  it('refuses to enable when the deployment is unconfigured', async () => {
    const { service } = harness({}, false);
    await expect(
      service.update(ctx, 'web_research', { enabled: true }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    // disabling remains legal
    const state = await service.update(ctx, 'web_research', { enabled: false });
    expect(state.enabled).toBe(false);
  });
  it('rejects malformed input', async () => {
    const { service } = harness({}, true);
    await expect(
      service.update(ctx, 'web_research', { enabled: 'yes' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
