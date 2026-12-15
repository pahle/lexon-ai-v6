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
import {
  DocumentEditDecisionInputSchema,
  EditorDraftSaveInputSchema,
  EditorLockHeartbeatInputSchema,
  EditorVersionRenameInputSchema,
  EditorVersionSaveInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { EditorDraftsService } from './editor-drafts.service.js';
import { EditorVersionsService } from './editor-versions.service.js';
import { EditorExportService } from './editor-export.service.js';
import { EditorEditsService } from './editor-edits.service.js';
import { EditorLocksService } from './editor-locks.service.js';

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

@Controller('projects/:projectId/documents/:documentId/editor')
export class EditorController {
  constructor(
    private readonly locks: EditorLocksService,
    private readonly drafts: EditorDraftsService,
    private readonly versions: EditorVersionsService,
    private readonly exports: EditorExportService,
    private readonly edits: EditorEditsService,
  ) {}

  @Get()
  async open(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.drafts.open(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
    );
  }

  @Put('draft')
  async saveDraft(
    @Param('projectId') projectId: string,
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
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      input,
      new Uint8Array(Buffer.concat(chunks)),
    );
  }

  @Get('draft')
  async downloadDraft(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Res() response: Response,
  ) {
    const result = await this.drafts.download(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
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
  async discardDraft(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.drafts.discard(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
    );
  }

  @Post('lock')
  async acquire(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return wire(
      await this.locks.acquire(
        currentTenantContext(),
        { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
        UuidSchema.parse(documentId),
      ),
    );
  }

  @Post('lock/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = EditorLockHeartbeatInputSchema.parse(body);
    return wire(
      await this.locks.heartbeat(
        currentTenantContext(),
        { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
        UuidSchema.parse(documentId),
        input.leaseToken,
      ),
    );
  }
  @Post('lock/release')
  @HttpCode(200)
  async release(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const input = EditorLockHeartbeatInputSchema.parse(body);
    return this.locks.release(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      input.leaseToken,
    );
  }

  @Post('lock/force-release')
  @HttpCode(200)
  async forceRelease(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.locks.forceRelease(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
    );
  }
  @Get('edits')
  listEdits(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.edits.list(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
    );
  }

  @Post('edits/:editId/decision')
  @HttpCode(200)
  async decideEdit(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('editId') editId: string,
    @Body() body: unknown,
  ) {
    const input = DocumentEditDecisionInputSchema.parse(body);
    return this.edits.decide(
      currentTenantContext(),
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      UuidSchema.parse(editId),
      input,
    );
  }

  @Get('export')
  async export(
    @Param('projectId') projectId: string,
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
      { kind: 'project' as const, projectId: UuidSchema.parse(projectId) },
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
    @Param('projectId') projectId: string,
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
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      input,
      new Uint8Array(Buffer.concat(chunks)),
    );
  }

  @Post('versions/:versionId/restore')
  async restoreVersion(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.versions.restore(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
    );
  }

  @Post('versions/:versionId/rename')
  @HttpCode(200)
  async renameVersion(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    const input = EditorVersionRenameInputSchema.parse(body);
    return this.versions.rename(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
      input.originalFileName,
    );
  }

  @Delete('versions/:versionId')
  async deleteVersion(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.versions.delete(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(documentId),
      UuidSchema.parse(versionId),
    );
  }
}
