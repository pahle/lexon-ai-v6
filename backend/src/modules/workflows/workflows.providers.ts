import type { Provider } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { WorkflowsService } from './workflows.service.js';
import { QuickActionsService } from './quick-actions.service.js';

/** Composed by the API root module, matching the memory module pattern:
 * TenantDatabase only exists in the root import graph. */
export function workflowsApiProviders(): Provider[] {
  return [
    {
      provide: WorkflowsService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) => new WorkflowsService(database),
    },
    {
      provide: QuickActionsService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new QuickActionsService(database),
    },
  ];
}
