import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { LibraryScopeSchema, LibraryKindSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { LibraryCopyService } from './library-copy.service.js';

@Controller('library')
export class LibraryCopyController {
  constructor(private readonly copies: LibraryCopyService) {}

  @Post(':scope/:kind/documents/copy')
  copy(
    @Param('scope') scope: string,
    @Param('kind') kind: string,
    @Body() input: unknown,
  ) {
    return this.copies.copyDocuments(
      currentTenantContext(),
      LibraryScopeSchema.parse(scope),
      LibraryKindSchema.parse(kind),
      input,
    );
  }

  @Get('presets')
  presets() {
    return { items: this.copies.presets() };
  }

  @Post('presets/:presetId/import')
  @HttpCode(201)
  importPreset(@Param('presetId') presetId: string, @Body() input: unknown) {
    return this.copies.importPreset(currentTenantContext(), presetId, input);
  }
}
