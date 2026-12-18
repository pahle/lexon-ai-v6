// The tabular FeatureAvailability provider (F13): tabular review is core
// product surface, not a deployment-gated add-on — production answers true
// for tabular.read unconditionally. The OFF direction is exercised by the
// eval harness, which either omits the provider (absence means no
// feature-gated capability is ever granted — the safe default) or installs
// its own; this keeps the inactive 16,384-token envelope byte-exact.

import type { FeatureAvailability } from '../chat/index.js';

export function createTabularAvailability(): FeatureAvailability {
  return {
    isAvailableForUser: async (capability) => capability === 'tabular.read',
  };
}
