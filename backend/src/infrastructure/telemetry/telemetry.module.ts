import {
  Module,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestModule,
  RequestMethod,
} from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { LoggerModule } from 'nestjs-pino';
import type { RuntimeName } from '../../config/runtime-config.js';
import { SentryTunnelMiddleware } from './sentry-tunnel.middleware.js';
import { createLoggingOptions } from './logging.js';

// F20 task 6 (spec S7): the envelope tunnel mounts only for the api
// runtime. One runtime runs per process, so a module-level binding is
// sufficient and keeps root.module.ts untouched.
let telemetryRuntime: RuntimeName = 'api';

@Module({})
export class TelemetryModule implements NestModule {
  static forRuntime(runtime: RuntimeName): DynamicModule {
    telemetryRuntime = runtime;
    return {
      module: TelemetryModule,
      imports: [
        TerminusModule,
        LoggerModule.forRoot(createLoggingOptions(runtime)),
      ],
      providers: runtime === 'api' ? [SentryTunnelMiddleware] : [],
      exports: [LoggerModule, TerminusModule],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    if (telemetryRuntime !== 'api') return;
    consumer.apply(SentryTunnelMiddleware).forRoutes({
      path: 'telemetry/sentry-tunnel',
      method: RequestMethod.POST,
    });
  }
}
