import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  AccountRoute,
  PublicRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { IdentityError } from '../identity-access/index.js';
import { AddinSessionService } from './addin-session.service.js';

/**
 * F19 task 6 machine endpoints (spec §4.2): ticket exchange and refresh are
 * pre-authentication public routes — the ticket/refresh secrets ARE the
 * credentials and every failure is the uniform rejection. Sign-out is the
 * bearer-channel authenticated inverse.
 */
@Controller('word-addin')
export class AddinSessionController {
  constructor(private readonly sessions: AddinSessionService) {}

  @Post('exchange')
  @PublicRoute()
  @HttpCode(201)
  exchange(@Body() body: unknown) {
    return this.sessions.exchange(body);
  }

  @Post('refresh')
  @PublicRoute()
  @HttpCode(201)
  refresh(@Body() body: unknown) {
    return this.sessions.refresh(body);
  }

  @Post('sign-out')
  @AccountRoute()
  @HttpCode(200)
  signOut(@Body() body: unknown) {
    const identity = currentVerifiedIdentity();
    if (identity.channel !== 'bearer')
      throw new IdentityError('AUTH_REQUIRED', 401);
    return this.sessions.signOut(
      {
        orgId: identity.activeOrganizationId,
        userId: identity.userId,
        sessionId: identity.sessionId,
      },
      body,
    );
  }
}
