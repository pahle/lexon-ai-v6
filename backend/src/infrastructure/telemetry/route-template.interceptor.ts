import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ApplicationConfig } from '@nestjs/core';
import { PATH_METADATA } from '@nestjs/common/constants';
import type { Observable } from 'rxjs';

export const ROUTE_TEMPLATE_REQUEST_KEY = 'lexonRouteTemplate';

function firstPath(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' ? raw.replace(/^\/+|\/+$/g, '') : '';
}

/** Captures the controller/method template while the matched route is still
 * known. Express error layers overwrite `req.route` before response logging,
 * so reading it at completion reports the wildcard error layer instead. */
@Injectable()
export class RouteTemplateInterceptor implements NestInterceptor {
  constructor(private readonly applicationConfig: ApplicationConfig) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType<'http' | 'ws' | 'rpc'>() === 'http') {
      const request = context
        .switchToHttp()
        .getRequest<Record<string, unknown>>();
      const controller = firstPath(
        Reflect.getMetadata(PATH_METADATA, context.getClass()),
      );
      const method = firstPath(
        Reflect.getMetadata(PATH_METADATA, context.getHandler()),
      );
      const prefix = firstPath(this.applicationConfig.getGlobalPrefix());
      const template = `/${[prefix, controller, method].filter(Boolean).join('/')}`;
      request[ROUTE_TEMPLATE_REQUEST_KEY] = template;
    }
    return next.handle();
  }
}
