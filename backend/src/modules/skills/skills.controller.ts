import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { SkillsService } from './skills.service.js';

@Controller('skills')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get() list(@Query('scope') scope?: string, @Query('q') q?: string) {
    return this.skills.list(currentTenantContext(), {
      scope: scope as never,
      q,
    });
  }

  @Get(':key') get(@Param('key') key: string) {
    return this.skills.get(currentTenantContext(), decodeURIComponent(key));
  }

  @Post() create(@Body() body: unknown) {
    return this.skills.create(currentTenantContext(), body as never);
  }

  @Patch(':key') update(@Param('key') key: string, @Body() body: unknown) {
    return this.skills.update(
      currentTenantContext(),
      decodeURIComponent(key),
      body as never,
    );
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@Param('key') key: string) {
    return this.skills.remove(currentTenantContext(), decodeURIComponent(key));
  }

  @Post(':key/duplicate') duplicate(
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.skills.duplicate(
      currentTenantContext(),
      decodeURIComponent(key),
      body as never,
    );
  }

  @Put(':key/references') putReference(
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.skills.putReference(
      currentTenantContext(),
      decodeURIComponent(key),
      body as never,
    );
  }

  @Delete(':key/references')
  @HttpCode(200)
  deleteReference(@Param('key') key: string, @Query('path') path: string) {
    return this.skills.deleteReference(
      currentTenantContext(),
      decodeURIComponent(key),
      path,
    );
  }

  @Put('me/preferences/:key') setPreference(
    @Param('key') key: string,
    @Body() body: { enabled: boolean },
  ) {
    return this.skills.setPreference(
      currentTenantContext(),
      decodeURIComponent(key),
      body.enabled === true,
    );
  }

  @Put(':key/org-enabled') setOrgEnabled(
    @Param('key') key: string,
    @Body() body: { enabled: boolean },
  ) {
    return this.skills.setOrgEnabled(
      currentTenantContext(),
      decodeURIComponent(key),
      body.enabled === true,
    );
  }
}

@Controller('projects/:projectId/pinned-skills')
export class SkillPinsController {
  constructor(private readonly skills: SkillsService) {}

  @Get() list(@Param('projectId') projectId: string) {
    return this.skills.listPins(
      currentTenantContext(),
      UuidSchema.parse(projectId),
    );
  }

  @Put(':key') pin(
    @Param('projectId') projectId: string,
    @Param('key') key: string,
  ) {
    return this.skills.pin(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      decodeURIComponent(key),
    );
  }

  @Delete(':key')
  @HttpCode(200)
  unpin(@Param('projectId') projectId: string, @Param('key') key: string) {
    return this.skills.unpin(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      decodeURIComponent(key),
    );
  }
}
