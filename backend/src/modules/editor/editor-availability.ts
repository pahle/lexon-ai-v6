import type { FeatureAvailability } from '../chat/index.js';

/** Editor write is core product surface once F14 ships. The feature-gated
 * registry seam still matters: eval harnesses and deployments that omit this
 * provider receive the safe inactive instruction/tool envelope byte-for-byte. */
export function createEditorAvailability(): FeatureAvailability {
  return {
    isAvailableForUser: async (capability) => capability === 'editor.write',
  };
}
