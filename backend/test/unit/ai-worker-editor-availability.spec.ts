import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { RuntimeConfig } from '../../src/config/runtime-config.js';
import { aiWorkerProviders } from '../../src/bootstrap/ai-worker-providers.js';
import {
  AiRunRepository,
  AiStepRepository,
  OutboxRepository,
  type TenantDatabase,
} from '../../src/infrastructure/db/index.js';
import type { ModelGateway } from '../../src/infrastructure/ai/index.js';
import type { CancelSignals } from '../../src/infrastructure/queue/index.js';
import type { RunAuthorizationService } from '../../src/modules/identity-access/index.js';
import {
  RunRegistry,
  StepExecutor,
  type FeatureAvailability,
} from '../../src/modules/chat/index.js';
import type { ChatTitleService } from '../../src/modules/chat/chat-title.service.js';

test('the production ai-worker step executor preserves editor.write for edit_document', async () => {
  const config = {
    webresearch: { tavilyApiKey: undefined },
    chat: {},
  } as Extract<RuntimeConfig, { runtime: 'ai-worker' }>;
  const provider = aiWorkerProviders(config).find(
    (candidate) =>
      typeof candidate === 'object' &&
      candidate !== null &&
      'provide' in candidate &&
      candidate.provide === StepExecutor,
  ) as { useFactory?: (...dependencies: unknown[]) => unknown } | undefined;
  if (!provider?.useFactory)
    throw new Error('Production StepExecutor provider unavailable');
  const executor = provider.useFactory(
    {} as TenantDatabase,
    new AiRunRepository(),
    new AiStepRepository(),
    new OutboxRepository(),
    new RunRegistry(),
    {} as RunAuthorizationService,
    {} as ModelGateway,
    {
      publicationDeadlineMs: 250,
      publish: async () => undefined,
      publishWithCursor: async () => undefined,
      finish: async () => undefined,
      publishCommitted: async () => 'written',
      recover: async () => undefined,
      removeKeys: async () => undefined,
      close: async () => undefined,
      removeRuns: async () => undefined,
    } as never,
    {} as CancelSignals,
    {} as ChatTitleService,
    { startWithin: async () => ({ runId: randomUUID() }) } as never,
  ) as StepExecutor;
  const availability = (
    executor as unknown as {
      options: { featureAvailability?: FeatureAvailability | null };
    }
  ).options.featureAvailability;
  await expect(
    availability?.isAvailableForUser(
      'editor.write',
      { userId: randomUUID(), orgId: randomUUID() },
      undefined,
    ),
  ).resolves.toBe(true);
});
