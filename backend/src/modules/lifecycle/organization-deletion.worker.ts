import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { OrganizationDeletionService } from './organization-deletion.service.js';

@Injectable()
export class OrganizationDeletionWorker
  implements OnModuleInit, OnModuleDestroy
{
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly service: OrganizationDeletionService,
    private readonly logger: PinoLogger,
  ) {}
  onModuleInit(): void {
    const pass = async () => {
      await this.service
        .processNext()
        .catch(() =>
          this.logger.error({ event: 'organization_deletion_failed' }),
        );
    };
    void pass();
    this.#timer = setInterval(() => void pass(), 30 * 1000);
  }
  onModuleDestroy(): void {
    if (this.#timer) clearInterval(this.#timer);
  }
}
