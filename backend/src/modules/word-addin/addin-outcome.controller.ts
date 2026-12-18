import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { addinInsertionOutcomeReportSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentVerifiedIdentity,
  IdentityError,
} from '../identity-access/index.js';
import {
  AddinInsertionOutcomeError,
  AddinInsertionOutcomeService,
} from './addin-outcome.service.js';

@Controller('word-addin')
export class AddinInsertionOutcomeController {
  constructor(private readonly outcomes: AddinInsertionOutcomeService) {}

  @Post('insertion-outcome')
  @AccountRoute()
  @HttpCode(200)
  async report(@Body() body: unknown) {
    const identity = currentVerifiedIdentity();
    if (identity.channel !== 'bearer')
      throw new IdentityError('AUTH_REQUIRED', 401);
    const parsed = addinInsertionOutcomeReportSchema.safeParse(body);
    if (!parsed.success) throw new AddinInsertionOutcomeError();
    try {
      return await this.outcomes.report(
        {
          orgId: identity.activeOrganizationId,
          userId: identity.userId,
          sessionId: identity.sessionId,
        },
        parsed.data,
      );
    } catch (error) {
      if (error instanceof AddinInsertionOutcomeError) throw error;
      throw new AddinInsertionOutcomeError();
    }
  }
}
