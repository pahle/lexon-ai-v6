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
  UuidSchema,
} from '@lexon/contracts';
import {
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import type { Request } from 'express';
import { EditorDraftsService } from './editor-drafts.service.js';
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
}
