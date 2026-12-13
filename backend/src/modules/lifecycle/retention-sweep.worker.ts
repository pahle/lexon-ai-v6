import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { RetentionSweepService } from './retention-sweep.service.js';

@Injectable()
export class RetentionSweepWorker implements OnModuleInit, OnModuleDestroy {
  #timers: ReturnType<typeof setInterval>[] = [];
  constructor(
    private readonly sweep: RetentionSweepService,
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    const pass = () =>
      this.sweep.sweep(new Date()).then(
        (counts) =>
          this.logger.info({ event: 'retention_sweep_pass', ...counts }),
        () => this.logger.error({ event: 'retention_sweep_failed' }),
      );
    void pass();
    this.#timers.push(setInterval(() => void pass(), 60 * 60 * 1000));
  }

  onModuleDestroy(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
  }
}
