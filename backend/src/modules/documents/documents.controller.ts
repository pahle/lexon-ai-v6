import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  DocumentRenameInputSchema,
  DocumentRetryInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  IdentityError,
  currentTenantContext,
} from '../identity-access/index.js';
import { DocumentsService } from './documents.service.js';

/** The five-header contract from the spec — applied to BOTH content and
 * download, including range responses. Direct navigation must never render
 * inline or execute: attachment disposition plus sandbox CSP plus nosniff. */
function applyContentHeaders(
  res: Response,
  input: { fileName: string; mediaType: string },
) {
  const ascii = input.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  const encoded = encodeURIComponent(input.fileName).replace(/'/g, '%27');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
  );
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', input.mediaType);
  res.setHeader('Accept-Ranges', 'bytes');
}

@Controller('projects/:projectId/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get() async list(
    @Param('projectId') projectId: string,
    @Query('query') query: string | undefined,
    @Query('sort') sort: string | undefined,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsedLimit = limit !== undefined ? Number.parseInt(limit, 10) : undefined;
    if (
      parsedLimit !== undefined &&
      (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100)
    )
      throw new IdentityError('VALIDATION_ERROR', 400);
    if (sort !== undefined && sort !== 'name' && sort !== 'uploaded')
      throw new IdentityError('VALIDATION_ERROR', 400);
    const result = await this.documents.list(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      {
        ...(query !== undefined ? { query } : {}),
        ...(sort !== undefined ? { sort: sort as 'name' | 'uploaded' } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
        ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
        ...(ifNoneMatch !== undefined ? { ifNoneMatch } : {}),
      },
    );
    res.setHeader('etag', result.etag);
    res.setHeader('cache-control', 'no-store');
    if (result.notModified) {
      res.status(304).end();
      return;
    }
    return result.body;
  }

  @Get(':documentId') detail(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documents.detail(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
    );
  }

  @Get(':documentId/versions/:version/content')
  async content(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version') version: string,
    @Res() res: Response,
  ) {
    const result = await this.documents.readVersionBytes(
      currentTenantContext(),
      {
        projectId: UuidSchema.parse(projectId),
        documentId: UuidSchema.parse(documentId),
        versionNumber: Number.parseInt(version, 10),
      },
    );
    applyContentHeaders(res, result);
    res.end(Buffer.from(result.bytes));
  }

  @Get(':documentId/versions')
  versions(@Param('projectId') projectId: string, @Param('documentId') documentId: string) {
    return this.documents.versions(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
    );
  }

  @Get(':documentId/versions/:version/download')
  async download(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version') version: string,
    @Res() res: Response,
  ) {
    const result = await this.documents.downloadVersionBytes(
      currentTenantContext(),
      {
        projectId: UuidSchema.parse(projectId),
        documentId: UuidSchema.parse(documentId),
        versionNumber: Number.parseInt(version, 10),
      },
    );
    applyContentHeaders(res, result);
    res.end(Buffer.from(result.bytes));
  }

  @Patch(':documentId')
  async rename(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = DocumentRenameInputSchema.parse(body);
    await this.documents.rename(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
      input.displayName,
    );
    return { ok: true };
  }

  @Post(':documentId/retry')
  @HttpCode(202)
  async retry(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = DocumentRetryInputSchema.parse(body ?? {});
    await this.documents.retry(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
      input.versionId,
    );
    return { ok: true };
  }

  @Delete(':documentId')
  @HttpCode(204)
  async delete(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    await this.documents.delete(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
    );
  }
}
