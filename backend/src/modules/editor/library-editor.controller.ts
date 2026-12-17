import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { z } from 'zod';
import {
  DocumentEditDecisionInputSchema,
  EditorDraftSaveInputSchema,
  EditorLockHeartbeatInputSchema,
  EditorVersionRenameInputSchema,
  EditorVersionSaveInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import {
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import type { EditorContainer } from './editor-access.js';
import { EditorDraftsService } from './editor-drafts.service.js';
import { EditorLocksService } from './editor-locks.service.js';
import { EditorVersionsService } from './editor-versions.service.js';
import { EditorExportService } from './editor-export.service.js';
import { EditorContentService } from './editor-content.service.js';
import { EditorEditsService } from './editor-edits.service.js';

const scopeSchema = z.enum(['personal', 'firm']);
const kindSchema = z.enum(['files', 'templates']);

function container(scope: string, kind: string): EditorContainer {
  return {
    kind: 'library',
    scope: scopeSchema.parse(scope),
    libraryKind: kindSchema.parse(kind),
  };
}

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

interface LockRow {
  lease_token: string;
  holder_user_id: string;
  acquired_at: Date;
  heartbeat_at: Date;
  expires_at: Date;
}

function wire(row: LockRow) {
  return {
    leaseToken: row.lease_token,
    holderUserId: row.holder_user_id,
    acquiredAt: row.acquired_at,
    heartbeatAt: row.heartbeat_at,
    expiresAt: row.expires_at,
  };
}

@Controller('library/:scope/:kind/documents/:documentId/editor')
export class LibraryEditorController {
  constructor(
    private readonly locks: EditorLocksService,
    private readonly drafts: EditorDraftsService,
    private readonly versions: EditorVersionsService,
    private readonly exports: EditorExportService,
    private readonly content: EditorContentService,
    private readonly edits: EditorEditsService,
  ) {}

  @Get()
  open(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
  ) {
    return this.drafts.open(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
  }

  @Post('lock')
  async acquire(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
  ) {
    return wire(
      await this.locks.acquire(
        currentTenantContext(),
        container(scope, kind),
        UuidSchema.parse(documentId),
      ),
    );
  }

  @Post('lock/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = EditorLockHeartbeatInputSchema.parse(body);
    return wire(
      await this.locks.heartbeat(
        currentTenantContext(),
        container(scope, kind),
        UuidSchema.parse(documentId),
        input.leaseToken,
      ),
    );
  }

  @Post('lock/release')
  @HttpCode(200)
  async release(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = EditorLockHeartbeatInputSchema.parse(body);
    return this.locks.release(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      input.leaseToken,
    );
  }

  @Post('lock/force-release')
  @HttpCode(200)
  forceRelease(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
  ) {
    return this.locks.forceRelease(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
  }

  @Put('draft')
  async saveDraft(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Query() query: Record<string, string>,
    @Req() request: Request,
  ) {
    const input = EditorDraftSaveInputSchema.parse({
      baseVersionId: query.baseVersionId,
      sha256: query.sha256,
      sizeBytes: Number(query.sizeBytes),
    });
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk as Uint8Array);
      length += bytes.length;
      if (length > 50 * 1024 * 1024)
        throw new IdentityError('VALIDATION_ERROR', 400);
      chunks.push(bytes);
    }
    return this.drafts.save(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      input,
      new Uint8Array(Buffer.concat(chunks)),
    );
  }

  @Get('content')
  async downloadCanonical(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Res() response: Response,
  ) {
    const result = await this.content.currentDocx(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
    const ascii = result.fileName.replace(/[^ -~]/g, '_').replace(/"/g, '');
    const encoded = encodeURIComponent(result.fileName).replace(/'/g, '%27');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    );
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', result.mediaType);
    response.setHeader('Content-Length', String(result.totalLength));
    response.status(200);
    await pipeline(result.stream as never, response as never);
  }

  @Get('draft')
  async downloadDraft(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Res() response: Response,
  ) {
    const result = await this.drafts.download(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="working-draft.docx"',
    );
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', docxMedia);
    response.setHeader('Content-Length', String(result.sizeBytes));
    response.status(200);
    await pipeline(result.stream as never, response as never);
  }

  @Delete('draft')
  discardDraft(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
  ) {
    return this.drafts.discard(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
  }
  @Get('edits')
  listEdits(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
  ) {
    return this.edits.list(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
    );
  }

  @Post('edits/:editId/decision')
  @HttpCode(200)
  decideEdit(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Param('editId') editId: string,
    @Body() body: unknown,
  ) {
    const input = DocumentEditDecisionInputSchema.parse(body);
    return this.edits.decide(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      UuidSchema.parse(editId),
      input,
    );
  }

  @Get('export')
  async export(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Query('format') format: string | undefined,
    @Res() response: Response,
  ) {
    const parsed =
      format === 'pdf'
        ? 'pdf'
        : format === 'docx' || format === undefined
          ? 'docx'
          : null;
    if (!parsed) throw new IdentityError('VALIDATION_ERROR', 400);
    const result = await this.exports.export(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      parsed,
    );
    const ascii = result.fileName.replace(/[^ -~]/g, '_').replace(/"/g, '');
    const encoded = encodeURIComponent(result.fileName).replace(/'/g, '%27');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    );
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', result.mediaType);
    response.status(200);
    await pipeline(result.stream as never, response as never);
  }

  @Put('versions')
  @HttpCode(201)
  async saveVersion(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Query() query: Record<string, string>,
    @Req() request: Request,
  ) {
    const input = EditorVersionSaveInputSchema.parse({
      baseVersionId: query.baseVersionId,
      sha256: query.sha256,
      sizeBytes: Number(query.sizeBytes),
      ...(query.conflictBranch === 'true' ? { conflictBranch: true } : {}),
      ...(query.branchLabel ? { branchLabel: query.branchLabel } : {}),
    });
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk as Uint8Array);
      length += bytes.length;
      if (length > 50 * 1024 * 1024)
        throw new IdentityError('VALIDATION_ERROR', 400);
      chunks.push(bytes);
    }
    return this.versions.save(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      input,
      new Uint8Array(Buffer.concat(chunks)),
    );
  }

  @Post('versions/:versionId/restore')
  restoreVersion(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.versions.restore(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
    );
  }

  @Post('versions/:versionId/rename')
  @HttpCode(200)
  renameVersion(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    const input = EditorVersionRenameInputSchema.parse(body);
    return this.versions.rename(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
      input.originalFileName,
    );
  }

  @Delete('versions/:versionId')
  deleteVersion(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.versions.delete(
      currentTenantContext(),
      container(scope, kind),
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
    );
  }
}
