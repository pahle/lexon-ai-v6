import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { AuditExportService } from './audit-export.service.js';

@Injectable()
export class AuditExportWorker implements OnModuleInit, OnModuleDestroy {
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly service: AuditExportService,
    private readonly logger: PinoLogger,
  ) {}
  onModuleInit(): void {
    const pass = async () => {
      await this.service
        .processNext()
        .catch(() => this.logger.error({ event: 'audit_export_failed' }));
      await this.service
        .expireDue()
        .catch(() =>
          this.logger.error({ event: 'audit_export_expiry_failed' }),
        );
    };
    void pass();
    this.#timer = setInterval(() => void pass(), 60 * 1000);
  }
  onModuleDestroy(): void {
    if (this.#timer) clearInterval(this.#timer);
  }
}
