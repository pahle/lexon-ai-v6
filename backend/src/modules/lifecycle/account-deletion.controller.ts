import { Body, Controller, Get, Post } from '@nestjs/common';
import { AccountDeletionRequestSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { AccountDeletionService } from './account-deletion.service.js';

@Controller('identity/security/deletion')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post()
  @AccountRoute()
  delete(@Body() input: unknown) {
    const actor = currentVerifiedIdentity();
    return this.deletion.delete(
      {
        orgId: actor.activeOrganizationId,
        userId: actor.userId,
        role: 'member',
      },
      AccountDeletionRequestSchema.parse(input),
    );
  }

  @Get()
  @AccountRoute()
  status() {
    const actor = currentVerifiedIdentity();
    return this.deletion.status({
      orgId: actor.activeOrganizationId,
      userId: actor.userId,
      role: 'member',
    });
  }
}
