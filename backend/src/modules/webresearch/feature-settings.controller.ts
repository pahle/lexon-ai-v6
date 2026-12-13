import { Body, Controller, Get, Put } from '@nestjs/common';
import { currentTenantContext } from '../identity-access/index.js';
import { FeatureSettingsService } from './feature-settings.service.js';

@Controller('user-settings/features/web_research')
export class FeatureSettingsController {
  constructor(private readonly features: FeatureSettingsService) {}

  @Get() state() {
    return this.features.state(currentTenantContext(), 'web_research');
  }

  @Put() update(@Body() input: unknown) {
    return this.features.update(currentTenantContext(), 'web_research', input);
  }
}
