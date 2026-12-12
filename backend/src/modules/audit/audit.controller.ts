import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuditExportRequestSchema, AuditQuerySchema } from '@lexon/contracts';
import { UuidSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentVerifiedIdentity,
  IdentityError,
} from '../identity-access/index.js';
import { AuditReadService } from './audit-read.service.js';
import { AuditExportService } from './audit-export.service.js';

function auditQuery(input: Record<string, unknown>) {
  return AuditQuerySchema.parse(input);
}

@Controller('organizations/:organizationId/audit')
export class OrganizationAuditController {
  constructor(private readonly reads: AuditReadService) {}

  @Get()
  @AccountRoute()
  organization(
    @Param('organizationId') organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.reads.organization(
      currentVerifiedIdentity(),
      UuidSchema.parse(organizationId),
      auditQuery(query),
    );
  }

  @Get('actors')
  @AccountRoute()
  actors(
    @Param('organizationId') organizationId: string,
    @Query('q') q = '',
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : 20;
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50)
      throw new IdentityError('VALIDATION_ERROR', 400);
    return this.reads.actors(
      currentVerifiedIdentity(),
      UuidSchema.parse(organizationId),
      String(q).slice(0, 200),
      parsedLimit,
    );
  }
}

@Controller('audit')
export class AuditController {
  constructor(
    private readonly reads: AuditReadService,
    private readonly exports: AuditExportService,
  ) {}

  @Get('me')
  @AccountRoute()
  personal(@Query() query: Record<string, unknown>) {
    return this.reads.personal(currentVerifiedIdentity(), auditQuery(query));
  }

  @Post('exports')
  @AccountRoute()
  requestExport(@Body() input: unknown) {
    return this.exports.request(
      currentVerifiedIdentity(),
      AuditExportRequestSchema.parse(input),
    );
  }

  @Get('exports')
  @AccountRoute()
  listExports() {
    return this.exports.list(currentVerifiedIdentity());
  }

  @Get('exports/:exportId/download')
  @AccountRoute()
  async download(
    @Param('exportId') exportId: string,
    @Res() response: Response,
  ) {
    const file = await this.exports.download(
      currentVerifiedIdentity(),
      UuidSchema.parse(exportId),
    );
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    response.setHeader('Cache-Control', 'private,no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(Buffer.from(file.bytes));
  }
}
