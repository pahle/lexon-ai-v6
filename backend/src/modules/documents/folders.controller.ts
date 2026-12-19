import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  FolderCreateInputSchema,
  FolderRenameInputSchema,
  LibraryKindSchema,
  LibraryScopeSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  IdentityError,
  currentTenantContext,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { FoldersService } from './folders.service.js';
import type { FolderContainer } from './folder.repository.js';

function treeInput(input: {
  folderId: string | undefined;
  sort: string | undefined;
  cursor: string | undefined;
  limit: string | undefined;
}) {
  const parsedLimit =
    input.limit !== undefined ? Number.parseInt(input.limit, 10) : undefined;
  if (
    parsedLimit !== undefined &&
    (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100)
  )
    throw new IdentityError('VALIDATION_ERROR', 400);
  if (
    input.sort !== undefined &&
    input.sort !== 'name' &&
    input.sort !== 'uploaded'
  )
    throw new IdentityError('VALIDATION_ERROR', 400);
  return {
    ...(input.folderId !== undefined
      ? { folderId: UuidSchema.parse(input.folderId) }
      : {}),
    ...(input.sort !== undefined
      ? { sort: input.sort as 'name' | 'uploaded' }
      : {}),
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
  };
}

function projectContainer(projectId: string): FolderContainer {
  return { kind: 'project', projectId: UuidSchema.parse(projectId) };
}

function libraryContainer(
  scopeRaw: string,
  kindRaw: string,
  userId: string,
): FolderContainer {
  const scope = LibraryScopeSchema.parse(scopeRaw);
  const libraryKind = LibraryKindSchema.parse(kindRaw);
  return {
    kind: 'library',
    scope,
    libraryKind,
    ownerUserId: scope === 'personal' ? userId : null,
  };
}

@Controller('projects/:projectId/folders')
export class ProjectFoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get() tree(
    @Param('projectId') projectId: string,
    @Query('folderId') folderId: string | undefined,
    @Query('sort') sort: string | undefined,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
  ) {
    return this.folders.treeLevel(
      currentTenantContext(),
      currentVerifiedIdentity(),
      projectContainer(projectId),
      treeInput({ folderId, sort, cursor, limit }),
    );
  }

  @Post() create(@Param('projectId') projectId: string, @Body() body: unknown) {
    return this.folders.create(
      currentTenantContext(),
      projectContainer(projectId),
      FolderCreateInputSchema.parse(body),
    );
  }

  @Patch(':folderId') rename(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Body() body: unknown,
  ) {
    return this.folders.rename(
      currentTenantContext(),
      projectContainer(projectId),
      UuidSchema.parse(folderId),
      FolderRenameInputSchema.parse(body),
    );
  }
}

@Controller('library/:scope/:kind/folders')
export class LibraryFoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get() tree(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Query('folderId') folderId: string | undefined,
    @Query('sort') sort: string | undefined,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
  ) {
    const ctx = currentTenantContext();
    return this.folders.treeLevel(
      ctx,
      currentVerifiedIdentity(),
      libraryContainer(scope, kind, ctx.userId),
      treeInput({ folderId, sort, cursor, limit }),
    );
  }

  @Post() create(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
  ) {
    const ctx = currentTenantContext();
    return this.folders.create(
      ctx,
      libraryContainer(scope, kind, ctx.userId),
      FolderCreateInputSchema.parse(body),
    );
  }

  @Patch(':folderId') rename(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('folderId') folderId: string,
    @Body() body: unknown,
  ) {
    const ctx = currentTenantContext();
    return this.folders.rename(
      ctx,
      libraryContainer(scope, kind, ctx.userId),
      UuidSchema.parse(folderId),
      FolderRenameInputSchema.parse(body),
    );
  }
}
