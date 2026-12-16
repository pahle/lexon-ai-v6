import type { Provider } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { SseStreamReader } from '../../infrastructure/queue/index.js';
import type { RuntimeConfig } from '../../config/runtime-config.js';
import { TabularReviewAccessService } from './tabular-review-access.service.js';
import { TabularReviewService } from './tabular-review.service.js';
import {
  ReviewStreamPublisher,
  TabularReviewEventsService,
} from './tabular-review-streams.js';

export const TABULAR_STREAM_READER = Symbol('TABULAR_STREAM_READER');

/** API composition root providers. The central access service is registered
 * once here so controllers, SSE, chat, export, and worker adapters cannot
 * diverge into separate authorization implementations. */
export function tabularReviewApiProviders(
  config?: Extract<RuntimeConfig, { runtime: 'api' }>,
): Provider[] {
  const streaming: Provider[] = config
    ? [
        {
          provide: ReviewStreamPublisher,
          useFactory: () =>
            new ReviewStreamPublisher(
              config.valkey.streamsUrl,
              config.queuePrefix,
            ),
        },
        {
          provide: TABULAR_STREAM_READER,
          useFactory: () => new SseStreamReader(config.valkey.streamsUrl),
        },
        {
          provide: TabularReviewEventsService,
          inject: [TenantDatabase, TabularReviewAccessService, TABULAR_STREAM_READER],
          useFactory: (
            database: TenantDatabase,
            access: TabularReviewAccessService,
            reader: SseStreamReader,
          ) =>
            new TabularReviewEventsService(
              database,
              access,
              reader,
              config.queuePrefix,
            ),
        },
      ]
    : [];
  return [
    {
      provide: TabularReviewAccessService,
      inject: [TenantDatabase],
      useFactory: (database: TenantDatabase) =>
        new TabularReviewAccessService(database),
    },
    {
      provide: TabularReviewService,
      inject: [TenantDatabase, TabularReviewAccessService, ...(config ? [ReviewStreamPublisher] : [])],
      useFactory: (
        database: TenantDatabase,
        access: TabularReviewAccessService,
        publisher?: ReviewStreamPublisher,
      ) => new TabularReviewService(database, access, undefined, undefined, publisher),
    },
    ...streaming,
  ];
}
