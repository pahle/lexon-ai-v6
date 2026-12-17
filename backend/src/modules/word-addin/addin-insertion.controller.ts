import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { IdentityError } from '../identity-access/index.js';
import { addinInsertionPackageRequestSchema } from '@lexon/contracts';
import {
  AddinInsertionService,
  AddinInsertionError,
} from './addin-insertion.service.js';

/**
 * F19 task 9 insertion package endpoint (spec §4.8): bearer-channel only —
 * the add-in retrieves the fragment for an approved operation. Cookie
// callers are rejected uniformly as unauthenticated; every domain failure
 * surfaces as the same typed rejection so the endpoint is no oracle.
 */
@Controller('word-addin')
export class AddinInsertionController {
  constructor(private readonly insertion: AddinInsertionService) {}

  @Post('insertion-package')
  @AccountRoute()
  @HttpCode(200)
  async retrieve(@Body() body: unknown) {
    const identity = currentVerifiedIdentity();
    if (identity.channel !== 'bearer')
      throw new IdentityError('AUTH_REQUIRED', 401);
    const parsed = addinInsertionPackageRequestSchema.safeParse(body);
    if (!parsed.success) throw new AddinInsertionError();
    try {
      return await this.insertion.retrievePackage(
        {
          orgId: identity.activeOrganizationId,
          userId: identity.userId,
          sessionId: identity.sessionId,
        },
        parsed.data,
      );
    } catch (error) {
      if (error instanceof AddinInsertionError) throw error;
      throw new AddinInsertionError();
    }
  }
}
