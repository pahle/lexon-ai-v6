import { Controller, Get, Headers, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { LibraryDocumentSearchInputSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { DocumentsService } from './documents.service.js';

const collectionPathSchema = z.strictObject({
  scope: z.enum(['personal', 'firm']),
  kind: z.enum(['files', 'templates']),
});

@Controller('library/:scope/:kind/documents')
export class LibraryDocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  /** F7.2 task 7 flat filename search. Folder browse params are deliberately
   * absent until task 3; without `query` this is only the minimal flat
   * collection list needed to operate the search contract. */
  @Get()
  async list(
    @Param() params: unknown,
    @Query() query: unknown,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const collection = collectionPathSchema.parse(params);
    const input = LibraryDocumentSearchInputSchema.parse(query ?? {});
    const result = await this.documents.listLibrary(
      currentTenantContext(),
      collection,
      {
        ...(input.query !== undefined ? { query: input.query } : {}),
        ...(input.documentId !== undefined
          ? { documentId: input.documentId }
          : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(ifNoneMatch !== undefined ? { ifNoneMatch } : {}),
      },
    );
    res.setHeader('etag', result.etag);
    res.setHeader('cache-control', 'no-store');
    if (result.notModified) {
      // Passthrough responses remain framework-owned: setting the status and
      // returning undefined lets Nest perform the single empty 304 write.
      res.status(304);
      return;
    }
    return result.body;
  }
}
