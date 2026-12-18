import { Controller, Get } from '@nestjs/common';
import {
  AccountRoute,
  currentTenantContext,
  currentVerifiedIdentity,
  IdentityError,
} from '../identity-access/index.js';
import { QuickActionsService } from '../workflows/index.js';
import { projectWordQuickActions } from './addin-quick-actions.js';

/** Bearer-only Word-surface quick-action metadata. Cookie clients are
 * rejected uniformly; workflow instructions never leave the server. */
@Controller('word-addin')
@AccountRoute()
export class AddinQuickActionsController {
  constructor(private readonly quickActions: QuickActionsService) {}

  @Get('quick-actions')
  async list() {
    const identity = currentVerifiedIdentity();
    if (identity.channel !== 'bearer')
      throw new IdentityError('AUTH_REQUIRED', 401);
    const result = await this.quickActions.listHydrated(currentTenantContext());
    return {
      items: projectWordQuickActions(result.items),
      customized: result.customized,
    };
  }
}
