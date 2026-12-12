import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { UsageReconciliationService } from './usage-reconciliation.service.js';

/** Local ai-worker cadence for F17 usage operations. Both passes are
 * idempotent, advisory/service-lane fenced, and safe-logged counts only. */
@Injectable()
export class UsageOpsWorker implements OnModuleInit, OnModuleDestroy {
  #timers: ReturnType<typeof setInterval>[] = [];
  constructor(
    private readonly reconciliation: UsageReconciliationService,
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    const reconcile = () =>
      this.reconciliation.sweep().then(
        (counts) =>
          this.logger.info({ event: 'usage_reconciliation_pass', ...counts }),
        () => this.logger.error({ event: 'usage_reconciliation_failed' }),
      );
    void reconcile();
    this.#timers.push(setInterval(() => void reconcile(), 60 * 60 * 1000));
  }

  onModuleDestroy(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
  }
}
