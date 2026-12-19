import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Params } from 'nestjs-pino';
import type { Options } from 'pino-http';
import type { RuntimeName } from '../../config/runtime-config.js';
import { ROUTE_TEMPLATE_REQUEST_KEY } from './route-template.interceptor.js';

const identifier = /^[a-zA-Z0-9_-]{1,128}$/;
// Response codes are the declared contract enum; errorKind is a class name
// plus an optional driver code (SQLSTATE or ECONNREFUSED-style), never text.
const contractCode = /^[A-Z][A-Z0-9_]*$/;
const errorKindField = /^[A-Za-z_$][\w$]{0,63}(?::[0-9A-Z]{1,16})?$/;

const methodField = /^[A-Z][A-Z0-9_-]{0,15}$/;
const routeTemplateField = /^(?:unmatched|\/[^\s?]{1,240})$/;

/** Express mutates `req.route` while routing, so by response completion the
 * parameterised template (`/api/chats/:chatId`) is available without the
 * concrete ids or query string. Unmatched 404s carry a safe sentinel. */
export function requestRouteTemplate(req: IncomingMessage): string {
  const request = req as IncomingMessage & {
    baseUrl?: unknown;
    route?: unknown;
    [ROUTE_TEMPLATE_REQUEST_KEY]?: unknown;
  };
  const captured = request[ROUTE_TEMPLATE_REQUEST_KEY];
  if (typeof captured === 'string' && routeTemplateField.test(captured))
    return captured;
  const route = request.route as { path?: unknown } | undefined;
  const path = route?.path;
  if (typeof path !== 'string' || !path.startsWith('/')) return 'unmatched';
  const base = typeof request.baseUrl === 'string' ? request.baseUrl : '';
  const template = path === '/' ? base || '/' : `${base}${path}`;
  return routeTemplateField.test(template) ? template : 'unmatched';
}

const events = new Set([
  'job_processed',
  'http_request_failed',
  'boot_failed',
  'health_write_failed',
  'runtime_started',
  'runtime_stopped',
  'dispatcher_active',
  'dispatcher_standby',
  'dispatcher_retry',
  'sentry_tunnel_forwarded',
  'sentry_tunnel_rejected',
]);

export function createLoggingOptions(
  runtime: RuntimeName,
): Params & { pinoHttp: Options } {
  return {
    pinoHttp: {
      base: { runtime },
      redact: {
        paths: [
          'authorization',
          'cookie',
          'password',
          'token',
          'secret',
          'apiKey',
          'prompt',
          'message',
          'body',
          'documentText',
          'payload',
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers.if-none-match',
          'req.headers.x-lexon-client-address',
          'res.headers.set-cookie',
          'res.headers.etag',
          'res.headers.set-auth-token',
          'set-auth-token',
          'query',
          'req.query',
          'req.url',
          'url.query',
          'url.full',
          'http.target',
          'totp',
          'recoveryCode',
          'backupCodes',
        ],
        censor: '[REDACTED]',
      },
      genReqId: assignRequestId,
      customAttributeKeys: { reqId: 'requestId' },
      wrapSerializers: false,
      customProps: (req: IncomingMessage, res: { statusCode?: number }) =>
        typeof res.statusCode === 'number' && res.statusCode >= 400
          ? { routeTemplate: requestRouteTemplate(req) }
          : {},
      serializers: {
        req: (req: { id?: unknown; method?: unknown }) => ({
          id: req.id,
          method: req.method,
          routeTemplate: requestRouteTemplate(req as IncomingMessage),
        }),
        res: (res: { statusCode?: unknown }) => ({
          statusCode: res.statusCode,
        }),
        err: () => ({ type: 'Error' }),
      },
      formatters: {
        bindings(object) {
          const safe: Record<string, unknown> = {};
          if (object.runtime === runtime) safe.runtime = runtime;
          for (const name of [
            'requestId',
            'reqId',
            'jobId',
            'orgId',
            'userId',
          ]) {
            const value = object[name];
            if (typeof value === 'string' && identifier.test(value))
              safe[name === 'reqId' ? 'requestId' : name] = value;
          }
          return safe;
        },
        log(object) {
          const safe: Record<string, unknown> = {};
          for (const name of ['req', 'res', 'err'])
            if (object[name]) safe[name] = object[name];
          for (const name of ['requestId', 'jobId', 'orgId', 'userId']) {
            const value = object[name];
            if (typeof value === 'string' && identifier.test(value))
              safe[name] = value;
          }
          if (typeof object.event === 'string' && events.has(object.event))
            safe.event = object.event;
          if (typeof object.code === 'string' && contractCode.test(object.code))
            safe.code = object.code;
          if (
            typeof object.errorKind === 'string' &&
            errorKindField.test(object.errorKind)
          )
            safe.errorKind = object.errorKind;
          if (
            typeof object.method === 'string' &&
            methodField.test(object.method)
          )
            safe.method = object.method;
          if (
            typeof object.routeTemplate === 'string' &&
            routeTemplateField.test(object.routeTemplate)
          )
            safe.routeTemplate = object.routeTemplate;
          if (
            typeof object.responseTime === 'number' &&
            Number.isFinite(object.responseTime)
          )
            safe.responseTime = object.responseTime;
          if (Array.isArray(object.fields))
            safe.fields = object.fields.filter(
              (field: unknown) =>
                typeof field === 'string' && /^[A-Z][A-Z0-9_]*$/.test(field),
            );
          return safe;
        },
      },
      hooks: {
        streamWrite(line) {
          // Child bindings bypass the parent's log formatter in Pino 10.
          // Filter the complete serialized record as the final boundary.
          const record = JSON.parse(line) as Record<string, unknown>;
          const safe: Record<string, unknown> = {
            level: record.level,
            time: record.time,
            runtime,
            msg: 'Runtime event',
          };
          if (record.req && typeof record.req === 'object') {
            if (
              'id' in record.req &&
              typeof record.req.id === 'string' &&
              identifier.test(record.req.id)
            )
              safe.requestId = record.req.id;
            if (
              'method' in record.req &&
              typeof record.req.method === 'string' &&
              methodField.test(record.req.method)
            )
              safe.method = record.req.method;
            if (
              'routeTemplate' in record.req &&
              typeof record.req.routeTemplate === 'string' &&
              routeTemplateField.test(record.req.routeTemplate)
            )
              safe.routeTemplate = record.req.routeTemplate;
          }
          for (const name of ['requestId', 'jobId', 'orgId', 'userId']) {
            const value = record[name];
            if (typeof value === 'string' && identifier.test(value))
              safe[name] = value;
          }
          if (typeof record.event === 'string' && events.has(record.event))
            safe.event = record.event;
          if (typeof record.code === 'string' && contractCode.test(record.code))
            safe.code = record.code;
          if (
            typeof record.errorKind === 'string' &&
            errorKindField.test(record.errorKind)
          )
            safe.errorKind = record.errorKind;
          if (
            typeof record.method === 'string' &&
            methodField.test(record.method)
          )
            safe.method = record.method;
          if (
            typeof record.routeTemplate === 'string' &&
            routeTemplateField.test(record.routeTemplate)
          )
            safe.routeTemplate = record.routeTemplate;
          if (typeof record.responseTime === 'number')
            safe.responseTime = record.responseTime;
          if (Array.isArray(record.fields))
            safe.fields = record.fields.filter(
              (value: unknown) =>
                typeof value === 'string' && /^[A-Z][A-Z0-9_]*$/.test(value),
            );
          if (record.err) safe.err = { type: 'Error' };
          if (
            record.res &&
            typeof record.res === 'object' &&
            'statusCode' in record.res
          )
            safe.statusCode = record.res.statusCode;
          return `${JSON.stringify(safe)}\n`;
        },
        logMethod(args, method) {
          // Free-form strings and exception messages can contain client data.
          // Structured allowlisted metadata supplies operational context.
          const object =
            typeof args[0] === 'object' && args[0] !== null ? args[0] : {};
          method.call(this, object, 'Runtime event');
        },
      },
    },
  };
}

export function assignRequestId(
  req: IncomingMessage,
  res: ServerResponse,
): string {
  const supplied = req.headers['x-request-id'];
  const requestId =
    typeof supplied === 'string' && identifier.test(supplied)
      ? supplied
      : randomUUID();
  res.setHeader('x-request-id', requestId);
  return requestId;
}
