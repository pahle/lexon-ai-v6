// The feature-settings service (F11 spec S10): per-user feature state plus
// the deployment availability computation. `available` is false when the
// deployment has no provider key — the frontend hides the toggle entirely,
// and the capability seam independently refuses grants (defense in depth).

import { z } from 'zod';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { FeatureSettingsRepository } from './feature-settings.repository.js';

export const FEATURE_KEYS = ['web_research'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

const UpdateInputSchema = z.strictObject({ enabled: z.boolean() });

export interface FeatureState {
  readonly enabled: boolean;
  readonly available: boolean;
}

export class FeatureSettingsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly deploymentConfigured: boolean,
  ) {}

  private readonly repository = new FeatureSettingsRepository();

  async state(
    context: TenantRequestContext,
    feature: FeatureKey,
  ): Promise<FeatureState> {
    return this.database.withTenant(context, async (tx) => {
      const enabled = await this.repository.enabled(tx, feature);
      // Default OFF per the brief — absence of a row means disabled.
      return {
        enabled: enabled ?? false,
        available: this.deploymentConfigured,
      };
    });
  }

  async update(
    context: TenantRequestContext,
    feature: FeatureKey,
    input: unknown,
  ): Promise<FeatureState> {
    const parsed = UpdateInputSchema.safeParse(input);
    if (!parsed.success) throw new IdentityError('VALIDATION_ERROR', 400);
    // Refusing to enable on an unconfigured deployment is the same rule the
    // capability seam applies — the setting would be meaningless.
    if (parsed.data.enabled && !this.deploymentConfigured)
      throw new IdentityError('CONFLICT', 409);
    return this.database.withTenant(context, async (tx) => {
      const row = await this.repository.setEnabled(
        tx,
        feature,
        parsed.data.enabled,
      );
      return { enabled: row.enabled, available: this.deploymentConfigured };
    });
  }
}
