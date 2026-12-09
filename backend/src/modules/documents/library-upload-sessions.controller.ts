import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { UuidSchema } from '@lexon/contracts';
import {
  currentTenantContext,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { UploadSessionsService } from './upload-sessions.service.js';
import type { UploadContainer } from './upload-directory.repository.js';

const scopeSchema = z.enum(['personal', 'firm']);
const kindSchema = z.enum(['files', 'templates']);

function container(
  scopeInput: string,
  kindInput: string,
  userId: string,
): UploadContainer {
  const scope = scopeSchema.parse(scopeInput);
  return {
    kind: 'library',
    scope,
    libraryKind: kindSchema.parse(kindInput),
    ownerUserId: scope === 'personal' ? userId : null,
  };
}

/** F7.2 library upload sessions. The fixed scope/kind path is the collection
 * address; a personal collection is always the caller's own `(workspace,user)`
 * pair and never takes an owner id from the wire. */
@Controller('library/:scope/:kind/upload-sessions')
export class LibraryUploadSessionsController {
  constructor(private readonly sessions: UploadSessionsService) {}

  @Post() create(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() input: unknown,
  ) {
    const ctx = currentTenantContext();
    return this.sessions.create(
      ctx,
      currentVerifiedIdentity(),
      container(scope, kind, ctx.userId),
      input,
    );
  }

  @Get(':sessionId') get(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('sessionId') sessionId: string,
  ) {
    const ctx = currentTenantContext();
    return this.sessions.get(
      ctx,
      container(scope, kind, ctx.userId),
      UuidSchema.parse(sessionId),
    );
  }

  @Post(':sessionId/files/:fileId/complete')
  @HttpCode(200)
  complete(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('sessionId') sessionId: string,
    @Param('fileId') fileId: string,
  ) {
    const ctx = currentTenantContext();
    return this.sessions.complete(
      ctx,
      container(scope, kind, ctx.userId),
      UuidSchema.parse(sessionId),
      UuidSchema.parse(fileId),
    );
  }

  @Post(':sessionId/cancel')
  @HttpCode(204)
  cancel(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('sessionId') sessionId: string,
  ) {
    const ctx = currentTenantContext();
    return this.sessions.cancel(
      ctx,
      container(scope, kind, ctx.userId),
      UuidSchema.parse(sessionId),
    );
  }
}
