import { Body, Controller, Get, Patch } from '@nestjs/common';
import { UsageLimitInputSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { UsageQuotaService } from './quota.service.js';

@Controller('organizations/active/usage')
export class UsageQuotaController {
  constructor(private readonly quotas: UsageQuotaService) {}

  @Get()
  @AccountRoute()
  get() {
    return this.quotas.getSummary(currentVerifiedIdentity());
  }

  @Patch('limit')
  @AccountRoute()
  setLimit(@Body() input: unknown) {
    return this.quotas.setMonthlyLimit(
      currentVerifiedIdentity(),
      UsageLimitInputSchema.parse(input).monthlyCreditLimit,
    );
  }
}
