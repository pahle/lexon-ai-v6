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
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import {
  DocumentContentSourceSchema,
  DocumentOcrRetryInputSchema,
  DocumentPreviewRetryInputSchema,
  DocumentRenameInputSchema,
  DocumentRetryInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  IdentityError,
  currentTenantContext,
} from '../identity-access/index.js';
import { DocumentsService } from './documents.service.js';

/** RFC 9110 single-range parsing. Unsupported shapes — multiple ranges,
 * malformed numbers, inverted spans, zero-length suffixes — are ignored
 * wholesale per the RFC license, so the route answers a full 200 rather
 * than inventing error semantics the spec does not define. */
function parseRangeHeader(
  header: string | undefined,
):
  | { kind: 'span'; start: number; endInclusive: number | null }
  | { kind: 'suffix'; length: number }
  | null {
  if (header === undefined || !header.startsWith('bytes=')) return null;
  const spec = header.slice('bytes='.length).trim();
  if (spec.includes(',')) return null;
  const dash = spec.indexOf('-');
  if (dash < 0) return null;
  const left = spec.slice(0, dash).trim();
  const right = spec.slice(dash + 1).trim();
  const numeric = (raw: string) =>
    /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
  if (left === '') {
    const suffix = numeric(right);
    if (suffix === null || suffix < 1) return null;
    return { kind: 'suffix', length: suffix };
  }
  const start = numeric(left);
  if (start === null) return null;
  if (right === '') return { kind: 'span', start, endInclusive: null };
  const end = numeric(right);
  if (end === null || end < start) return null;
  return { kind: 'span', start, endInclusive: end };
}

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
    const parsedLimit =
      limit !== undefined ? Number.parseInt(limit, 10) : undefined;
    if (
      parsedLimit !== undefined &&
      (!Number.isSafeInteger(parsedLimit) ||
        parsedLimit < 1 ||
        parsedLimit > 100)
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
      // Passthrough responses remain framework-owned: setting the status and
      // returning undefined lets Nest perform the single empty 304 write.
      res.status(304);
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
    @Query('source') source: string | undefined,
    @Headers('range') rangeHeader: string | undefined,
    @Res() res: Response,
  ) {
    const parsed = parseRangeHeader(rangeHeader);
    const contentSource =
      source === undefined
        ? undefined
        : DocumentContentSourceSchema.parse(source);
    const result = await this.documents.viewVersionBytes(
      currentTenantContext(),
      {
        projectId: UuidSchema.parse(projectId),
        documentId: UuidSchema.parse(documentId),
        versionNumber: Number.parseInt(version, 10),
        ...(contentSource !== undefined ? { source: contentSource } : {}),
      },
      parsed ?? undefined,
    );
    applyContentHeaders(res, result);
    if (result.kind === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${result.totalLength}`);
      res.status(416).end();
      return;
    }
    if (result.kind === 'range') {
      res.setHeader(
        'Content-Range',
        `bytes ${result.start}-${result.endInclusive}/${result.totalLength}`,
      );
      res.status(206);
      res.end(Buffer.from(result.bytes));
      return;
    }
    // Streamed plaintext: segment-at-a-time decryption feeds the response
    // directly — the whole file never resides in memory.
    res.status(200);
    await pipeline(result.stream as never, res as never);
  }

  @Get(':documentId/versions')
  versions(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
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
    res.status(200);
    await pipeline(result.stream as never, res as never);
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

  @Post(':documentId/versions/:versionId/ocr:retry')
  @HttpCode(202)
  async retryOcr(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    DocumentOcrRetryInputSchema.parse(body ?? {});
    await this.documents.retryOcr(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
    );
    return { ok: true };
  }

  @Post(':documentId/versions/:versionId/preview:retry')
  @HttpCode(202)
  async retryPreview(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    DocumentPreviewRetryInputSchema.parse(body ?? {});
    await this.documents.retryPreview(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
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
