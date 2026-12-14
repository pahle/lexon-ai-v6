import type { Provider } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { SkillsService } from './skills.service.js';

/** Composed by the API root module, matching the workflows module pattern:
 * TenantDatabase only exists in the root import graph. */
export function skillsApiProviders(): Provider[] {
  return [
    {
      provide: SkillsService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) => new SkillsService(database),
    },
  ];
}
