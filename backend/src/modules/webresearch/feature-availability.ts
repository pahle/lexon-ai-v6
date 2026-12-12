// The webresearch FeatureAvailability provider (F11 spec S5): a
// feature-gated capability is granted only when (1) the deployment has a
// provider key configured and (2) the user\'s feature setting is enabled.
// The user-setting reader is injected — T7 wires the real repository; until
// then the callback defaults to disabled, which is the safe direction.

import type { FeatureAvailability } from '../chat/index.js';

export interface WebresearchAvailabilityDeps {
  readonly deploymentConfigured: boolean;
  readonly userFeatureEnabled?: (
    userId: string,
    feature: string,
    tx?: import('../../infrastructure/db/index.js').TenantSession,
  ) => Promise<boolean>;
}

export function createWebresearchAvailability(
  deps: WebresearchAvailabilityDeps,
): FeatureAvailability {
  return {
    isAvailableForUser: async (capability, actorFacts, tx) => {
      if (capability !== 'webresearch.read') return false;
      if (!deps.deploymentConfigured) return false;
      if (deps.userFeatureEnabled === undefined) return false;
      return deps.userFeatureEnabled(actorFacts.userId, 'web_research', tx);
    },
  };
}
