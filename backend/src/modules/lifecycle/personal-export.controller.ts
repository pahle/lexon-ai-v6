import { Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { UuidSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { PersonalExportService } from './personal-export.service.js';

@Controller('personal-exports')
export class PersonalExportController {
  constructor(private readonly exports: PersonalExportService) {}

  @Post()
  @AccountRoute()
  request() {
    const actor = currentVerifiedIdentity();
    return this.exports.request({
      orgId: actor.activeOrganizationId,
      userId: actor.userId,
      role: 'member',
    });
  }

  @Get()
  @AccountRoute()
  list() {
    const actor = currentVerifiedIdentity();
    return this.exports.list({
      orgId: actor.activeOrganizationId,
      userId: actor.userId,
      role: 'member',
    });
  }

  @Get(':exportId/download')
  @AccountRoute()
  async download(
    @Param('exportId') exportId: string,
    @Res() response: Response,
  ) {
    const actor = currentVerifiedIdentity();
    const file = await this.exports.download(
      {
        orgId: actor.activeOrganizationId,
        userId: actor.userId,
        role: 'member',
      },
      UuidSchema.parse(exportId),
    );
    response.statusCode = 200;
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    response.setHeader('Cache-Control', 'private,no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(Buffer.from(file.bytes));
  }
}
