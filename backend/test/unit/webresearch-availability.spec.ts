import { describe, expect, it } from 'vitest';
import { createWebresearchAvailability } from '../../src/modules/webresearch/feature-availability.js';

const actor = { userId: 'u1', orgId: 'o1' };

describe('webresearch FeatureAvailability', () => {
  it('unconfigured deployment never grants', async () => {
    const availability = createWebresearchAvailability({
      deploymentConfigured: false,
      userFeatureEnabled: async () => true,
    });
    expect(
      await availability.isAvailableForUser('webresearch.read', actor),
    ).toBe(false);
  });
  it('missing user-setting reader means disabled — the safe direction', async () => {
    const availability = createWebresearchAvailability({
      deploymentConfigured: true,
    });
    expect(
      await availability.isAvailableForUser('webresearch.read', actor),
    ).toBe(false);
  });
  it('user disabled means not granted', async () => {
    const availability = createWebresearchAvailability({
      deploymentConfigured: true,
      userFeatureEnabled: async () => false,
    });
    expect(
      await availability.isAvailableForUser('webresearch.read', actor),
    ).toBe(false);
  });
  it('configured + enabled grants webresearch.read only', async () => {
    const calls: string[] = [];
    const availability = createWebresearchAvailability({
      deploymentConfigured: true,
      userFeatureEnabled: async (userId, feature) => {
        calls.push(`${userId}:${feature}`);
        return true;
      },
    });
    expect(
      await availability.isAvailableForUser('webresearch.read', actor),
    ).toBe(true);
    expect(calls).toEqual(['u1:web_research']);
    expect(
      await availability.isAvailableForUser('other.capability', actor),
    ).toBe(false);
  });
});
