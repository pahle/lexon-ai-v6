import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  OrganizationDeletionRequestSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  AccountRoute,
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import { OrganizationDeletionService } from './organization-deletion.service.js';

@Controller('organizations/:organizationId/deletion')
export class OrganizationDeletionController {
  constructor(private readonly deletion: OrganizationDeletionService) {}

  @Post()
  @AccountRoute()
  request(
    @Param('organizationId') organizationId: string,
    @Body() input: unknown,
  ) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.deletion.request(
      ctx,
      OrganizationDeletionRequestSchema.parse(input),
    );
  }

  @Get()
  @AccountRoute()
  status(@Param('organizationId') organizationId: string) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.deletion.status(ctx);
  }
}
