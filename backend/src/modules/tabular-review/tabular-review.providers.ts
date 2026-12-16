import type { Provider } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { TabularReviewAccessService } from './tabular-review-access.service.js';
import { TabularReviewService } from './tabular-review.service.js';

/** API composition root providers. The central access service is registered
 * once here so controllers, SSE, chat, export, and worker adapters cannot
 * diverge into separate authorization implementations. */
export function tabularReviewApiProviders(): Provider[] {
  return [
    {
      provide: TabularReviewAccessService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new TabularReviewAccessService(database),
    },
    {
      provide: TabularReviewService,
      inject: [TenantDatabase, TabularReviewAccessService],
      useFactory: (
        database: TenantDatabase,
        access: TabularReviewAccessService,
      ) => new TabularReviewService(database, access),
    },
  ];
}
