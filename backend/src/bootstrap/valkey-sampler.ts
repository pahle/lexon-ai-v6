// F20 task 5 (spec S6): dispatcher-only periodic Valkey memory sampling.
// Memory pressure is server-wide, so the sampler reads through the queue
// connection's server; lifecycle is owned by the dispatcher entrypoint.
import { Redis } from 'ioredis';
import type { INestApplicationContext } from '@nestjs/common';
import type { RuntimeConfig } from '../config/runtime-config.js';
import { ValkeyMemorySampler } from '../infrastructure/telemetry/index.js';

export function wireValkeyMemorySampler(
  app: INestApplicationContext,
  config: RuntimeConfig,
): () => void {
  void app;
  const redis = new Redis(config.valkey.queueUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  redis.on('error', () => undefined);
  void redis.connect().catch(() => undefined);
  const sampler = new ValkeyMemorySampler(redis);
  sampler.start(config.telemetry.valkeyMemorySampleIntervalMs);
  return () => {
    sampler.stop();
    redis.disconnect();
  };
}
