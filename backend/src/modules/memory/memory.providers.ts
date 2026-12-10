import type { Provider } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { MemoryService } from './memory.service.js';

/** Composed by the API root module, matching the projects/documents pattern:
 * TenantDatabase only exists in the root import graph. */
export function memoryApiProviders(): Provider[] {
  return [
    {
      provide: MemoryService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) => new MemoryService(database),
    },
  ];
}
