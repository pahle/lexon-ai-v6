// F20 task 5 (spec S6, LEX-ARC-001 §5.4): bounded Valkey memory sampling.
// Runs only on the dispatcher runtime, never blocks job processing, and is
// fail-soft — a Valkey hiccup must never crash the runtime.
import type { Redis } from 'ioredis';
import {
  getOperationalMetrics,
  type OperationalMetrics,
  type ValkeyPrefix,
} from './operational-metrics.js';

export interface ValkeyMemorySample {
  prefixBytes: Partial<Record<ValkeyPrefix, number>>;
  usedMemoryBytes: number;
  maxMemoryBytes: number;
}

const PREFIXES: readonly ValkeyPrefix[] = ['bull:', 'run:', 'rl:'];
const SCAN_BUDGET_PER_SAMPLE = 500;

export class ValkeyMemorySampler {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly redis: Pick<Redis, 'info' | 'config' | 'scan' | 'call'>,
    private readonly operationalMetrics: OperationalMetrics = getOperationalMetrics(),
  ) {}

  async sampleOnce(): Promise<ValkeyMemorySample | undefined> {
    try {
      const sample: ValkeyMemorySample = {
        prefixBytes: {},
        usedMemoryBytes: 0,
        maxMemoryBytes: 0,
      };
      const info = await this.redis.info('memory');
      const used = info.match(/used_memory:(\d+)/);
      if (used) sample.usedMemoryBytes = Number(used[1]);
      const config = (await this.redis.config('GET', 'maxmemory')) as
        [string, string] | string[];
      const raw = Array.isArray(config) ? config[1] : undefined;
      sample.maxMemoryBytes = raw ? Number(raw) : 0;

      let budget = SCAN_BUDGET_PER_SAMPLE;
      for (const prefix of PREFIXES) {
        if (budget <= 0) break;
        let cursor = '0';
        let total = 0;
        do {
          const [next, keys] = await this.redis.scan(
            cursor,
            'MATCH',
            `${prefix}*`,
            'COUNT',
            100,
          );
          cursor = next;
          for (const key of keys) {
            if (budget <= 0) break;
            budget -= 1;
            const usage = (await this.redis
              .call('MEMORY', 'USAGE', key, 'SAMPLES', 5)
              .catch(() => null)) as number | null;
            if (typeof usage === 'number') total += usage;
          }
        } while (cursor !== '0' && budget > 0);
        sample.prefixBytes[prefix] = total;
      }
      this.operationalMetrics.recordValkeyMemorySample(sample);
      return sample;
    } catch {
      // Fail-soft by design: telemetry must never take the runtime down.
      return undefined;
    }
  }

  start(intervalMs: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.sampleOnce().finally(() => {
        this.running = false;
      });
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
