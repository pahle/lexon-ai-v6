import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import {
  DocumentsBulkDeleteInputSchema,
  FolderDeleteInputSchema,
  LibraryKindSchema,
  LibraryScopeSchema,
  UuidSchema,
} from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import {
  FolderDeleteService,
  type DeleteContainer,
} from './folder-delete.service.js';

function libraryContainer(scope: string, kind: string): DeleteContainer {
  return {
    kind: 'library',
    scope: LibraryScopeSchema.parse(scope),
    libraryKind: LibraryKindSchema.parse(kind),
  };
}

/** Matter folder cascade endpoints. Enumeration is the exact-count read the
 * confirmation dialog displays; the delete re-verifies those counts under
 * lock inside the cascade transaction, so a stale confirmation is a clear
 * 409 — never a partial cascade. */
@Controller('projects/:projectId/folders')
export class ProjectFolderDeleteController {
  constructor(private readonly folders: FolderDeleteService) {}

  @Get(':folderId/delete-counts')
  async deleteCounts(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
  ) {
    return this.folders.deleteCounts(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(folderId),
    );
  }

  @Delete(':folderId')
  @HttpCode(204)
  async deleteFolder(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Body() body: unknown,
  ) {
    const counts = FolderDeleteInputSchema.parse(body);
    await this.folders.deleteFolder(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      UuidSchema.parse(folderId),
      counts,
    );
  }
}

/** Bulk document delete for a matter: per-item outcomes collected through
 * the same tombstone path as single deletes — each refusal is data, never a
 * partial failure mode. The route is container-scoped, so a document outside
 * this matter refuses exactly like an absent id. */
@Controller('projects/:projectId/documents')
export class ProjectDocumentsBulkDeleteController {
  constructor(private readonly folders: FolderDeleteService) {}

  @Post('delete')
  @HttpCode(200)
  async deleteDocuments(
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    const input = DocumentsBulkDeleteInputSchema.parse(body);
    return this.folders.deleteDocuments(
      currentTenantContext(),
      { kind: 'project', projectId: UuidSchema.parse(projectId) },
      input.ids,
    );
  }
}

/** Library folder cascade endpoints. The scope/kind pair selects the library
 * universe; for the personal scope the library is always the caller's own,
 * so the wire never carries an owner id. */
@Controller('library/:scope/:kind/folders')
export class LibraryFolderDeleteController {
  constructor(private readonly folders: FolderDeleteService) {}

  @Get(':folderId/delete-counts')
  async deleteCounts(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('folderId') folderId: string,
  ) {
    return this.folders.deleteCounts(
      currentTenantContext(),
      libraryContainer(scope, kind),
      UuidSchema.parse(folderId),
    );
  }

  @Delete(':folderId')
  @HttpCode(204)
  async deleteFolder(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Param('folderId') folderId: string,
    @Body() body: unknown,
  ) {
    const counts = FolderDeleteInputSchema.parse(body);
    await this.folders.deleteFolder(
      currentTenantContext(),
      libraryContainer(scope, kind),
      UuidSchema.parse(folderId),
      counts,
    );
  }
}

/** Bulk document delete for a library universe — same per-item contract as
 * the matter route, scoped to the addressed scope/kind container. */
@Controller('library/:scope/:kind/documents')
export class LibraryDocumentsBulkDeleteController {
  constructor(private readonly folders: FolderDeleteService) {}

  @Post('delete')
  @HttpCode(200)
  async deleteDocuments(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
  ) {
    const input = DocumentsBulkDeleteInputSchema.parse(body);
    return this.folders.deleteDocuments(
      currentTenantContext(),
      libraryContainer(scope, kind),
      input.ids,
    );
  }
}
