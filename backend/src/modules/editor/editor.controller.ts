import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { EditorLockHeartbeatInputSchema, UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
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
  constructor(private readonly locks: EditorLocksService) {}

  @Post('lock')
  async acquire(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
  ) {
    return wire(
      await this.locks.acquire(
        currentTenantContext(),
        UuidSchema.parse(projectId),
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
        UuidSchema.parse(projectId),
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
      UuidSchema.parse(projectId),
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
      UuidSchema.parse(projectId),
      UuidSchema.parse(documentId),
    );
  }
}
