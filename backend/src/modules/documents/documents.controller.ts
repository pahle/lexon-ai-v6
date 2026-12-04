import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  DocumentRenameInputSchema,
  DocumentRetryInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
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

  @Get() list(@Param('projectId') projectId: string) {
    return this.documents.list(
      currentTenantContext(),
      UuidSchema.parse(projectId),
    );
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
