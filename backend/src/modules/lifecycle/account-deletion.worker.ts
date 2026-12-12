import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { AccountDeletionService } from './account-deletion.service.js';

@Injectable()
export class AccountDeletionWorker implements OnModuleInit, OnModuleDestroy {
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly service: AccountDeletionService,
    private readonly logger: PinoLogger,
  ) {}
  onModuleInit(): void {
    const pass = async () => {
      await this.service
        .processNext()
        .catch(() => this.logger.error({ event: 'account_deletion_failed' }));
    };
    void pass();
    this.#timer = setInterval(() => void pass(), 30 * 1000);
  }
  onModuleDestroy(): void {
    if (this.#timer) clearInterval(this.#timer);
  }
}
