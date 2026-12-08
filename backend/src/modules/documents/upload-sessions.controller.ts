import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import {
  currentTenantContext,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { UploadSessionsService } from './upload-sessions.service.js';

/** F7 upload sessions — nested under the owning project. Response shapes are
 * the task-2 wire contracts: object keys never appear, presigned URLs only in
 * the create response, file names are wire data but never logged. */
@Controller('projects/:projectId/upload-sessions')
export class UploadSessionsController {
  constructor(private readonly sessions: UploadSessionsService) {}

  @Post() create(
    @Param('projectId') projectId: string,
    @Body() input: unknown,
  ) {
    return this.sessions.create(
      currentTenantContext(),
      currentVerifiedIdentity(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      input,
    );
  }

  @Get(':sessionId') get(
    @Param('projectId') projectId: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.sessions.get(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(sessionId),
    );
  }

  @Post(':sessionId/files/:fileId/complete')
  @HttpCode(200)
  complete(
    @Param('projectId') projectId: string,
    @Param('sessionId') sessionId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.sessions.complete(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(sessionId),
      UuidSchema.parse(fileId),
    );
  }

  @Post(':sessionId/cancel')
  @HttpCode(204)
  cancel(
    @Param('projectId') projectId: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.sessions.cancel(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(sessionId),
    );
  }
}
