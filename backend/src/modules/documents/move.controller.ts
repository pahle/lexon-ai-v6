import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { MoveInputSchema, UuidSchema } from '@lexon/contracts';
import {
  IdentityError,
  currentTenantContext,
} from '../identity-access/index.js';
import { MoveService } from './move.service.js';
import type { MoveContainer } from './move.repository.js';

// F7.2 task 4 — move routes (spec Q6): one bulk verb per object kind on both
// container shapes. 200 with the per-item accounting is the only success
// shape; wholesale container access failures are the uniform 404/403 pair.

const libraryScopeParam = z.enum(['personal', 'firm']);
const libraryKindParam = z.enum(['files', 'templates']);

function projectContainer(projectId: string): MoveContainer {
  return { kind: 'project', projectId: UuidSchema.parse(projectId) };
}

function libraryContainer(
  scopeRaw: string,
  kindRaw: string,
  userId: string,
): MoveContainer {
  const scope = libraryScopeParam.parse(scopeRaw);
  const libraryKind = libraryKindParam.parse(kindRaw);
  return {
    kind: 'library',
    scope,
    libraryKind,
    ownerUserId: scope === 'personal' ? userId : null,
  };
}

@Controller('projects/:projectId')
export class ProjectMoveController {
  constructor(private readonly moves: MoveService) {}

  @Post('documents/move') @HttpCode(200) moveDocuments(
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.moves.moveDocuments(
      currentTenantContext(),
      projectContainer(projectId),
      MoveInputSchema.parse(body),
    );
  }

  @Post('folders/move') @HttpCode(200) moveFolders(
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.moves.moveFolders(
      currentTenantContext(),
      projectContainer(projectId),
      MoveInputSchema.parse(body),
    );
  }
}

@Controller('library/:scope/:kind')
export class LibraryMoveController {
  constructor(private readonly moves: MoveService) {}

  @Post('documents/move') @HttpCode(200) moveDocuments(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
  ) {
    const ctx = currentTenantContext();
    if (!ctx.userId) throw new IdentityError('AUTH_REQUIRED', 401);
    return this.moves.moveDocuments(
      ctx,
      libraryContainer(scope, kind, ctx.userId),
      MoveInputSchema.parse(body),
    );
  }

  @Post('folders/move') @HttpCode(200) moveFolders(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
  ) {
    const ctx = currentTenantContext();
    if (!ctx.userId) throw new IdentityError('AUTH_REQUIRED', 401);
    return this.moves.moveFolders(
      ctx,
      libraryContainer(scope, kind, ctx.userId),
      MoveInputSchema.parse(body),
    );
  }
}
