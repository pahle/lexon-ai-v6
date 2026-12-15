// The skills FeatureAvailability provider (F21 spec S5): skills are core
// product surface, not a deployment-gated add-on — production answers true
// for skills.read unconditionally. The OFF direction is exercised by the
// eval harness, which either omits the provider (absence means no
// feature-gated capability is ever granted — the safe default) or installs
// its own; this is how the 16,384-token memory real-eval envelope stays
// intact on non-skill families (owner STOP-(a) clarification 1).

import type { FeatureAvailability } from '../chat/index.js';

export function createSkillsAvailability(): FeatureAvailability {
  return {
    isAvailableForUser: async (capability) => capability === 'skills.read',
  };
}

/** Composite dispatcher — one provider per capability family, selected by
 * capability name. Unknown capabilities resolve unavailable (safe). */
export function composeFeatureAvailability(
  providers: readonly FeatureAvailability[],
): FeatureAvailability {
  return {
    isAvailableForUser: async (capability, actorFacts, tx) => {
      for (const provider of providers)
        if (await provider.isAvailableForUser(capability, actorFacts, tx))
          return true;
      return false;
    },
  };
}
