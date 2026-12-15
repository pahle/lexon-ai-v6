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
} from '@nestjs/common';
import {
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
import type { Request } from 'express';
import { EditorDraftsService } from './editor-drafts.service.js';
import { EditorVersionsService } from './editor-versions.service.js';
import { EditorLocksService } from './editor-locks.service.js';

function wire(row: any) {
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
