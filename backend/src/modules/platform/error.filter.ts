import { IdentityError } from '../identity-access/index.js';
import { OrgQuotaExceededError } from '../usage/index.js';
import { z } from 'zod';
import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import type { Request, Response } from 'express';
import type { ErrorResponse } from '@lexon/contracts';
import { ChatApiError, SafeErrorMessages } from '@lexon/contracts';
import { pgFailure } from '../../infrastructure/db/index.js';
import { requestRouteTemplate } from '../../infrastructure/telemetry/logging.js';
import { routeFamily } from './route-family.js';

// A 23505 is a client conflict only for constraints we expect callers to hit.
// Any other unique violation stays a 500: chat-branches.spec.ts pins that an
// unexpected outbox uniqueness failure is a server error.
const CONFLICT_CONSTRAINTS = ['organization_slug_unique'];
const CONFLICT_SQLSTATES = ['23P01'];
// The run-capacity triggers (ops.ai_check_run_capacity) raise a 23514 when the
// global or per-organization active-run cap is full: a busy service, not a bug.
const CAPACITY_CONSTRAINTS = ['ai_global_capacity', 'ai_org_capacity'];
const UNAVAILABLE_SQLSTATES = ['57P01', '57P03'];
const UNAVAILABLE_MESSAGES = [
  'timeout exceeded when trying to connect',
  'ECONNREFUSED',
];
function chain(error: unknown): object[] {
  const out: object[] = [];
  let current = error;
  while (
    typeof current === 'object' &&
    current !== null &&
    out.length < 6 &&
    !out.includes(current)
  ) {
    out.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return out;
}
// R3b names http-errors `entity.parse.failed`; the installed Nest 12.3.2
// adapter instead turns body-parser's SyntaxError into a BadRequestException
// that carries the V8 "... JSON ..." message (express-adapter.js mapException).
// Both count as INVALID_JSON, and nothing else does.
function invalidJson(error: unknown): boolean {
  if (chain(error).some((e) => hasType(e, 'entity.parse.failed'))) return true;
  if (!(error instanceof HttpException) || error.getStatus() !== 400)
    return false;
  const body = error.getResponse();
  const message =
    typeof body === 'object' && body !== null
      ? (body as { message?: unknown }).message
      : body;
  return typeof message === 'string' && /\bJSON\b/.test(message);
}
function hasType(error: object, type: string): boolean {
  return (error as { type?: unknown }).type === type;
}
function uniqueConflict(error: unknown): boolean {
  return chain(error).some((e) => {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    return (
      code === '23505' &&
      typeof constraint === 'string' &&
      CONFLICT_CONSTRAINTS.includes(constraint)
    );
  });
}
function capacityExceeded(error: unknown): boolean {
  return chain(error).some((e) => {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    return (
      code === '23514' &&
      typeof constraint === 'string' &&
      CAPACITY_CONSTRAINTS.includes(constraint)
    );
  });
}
function databaseCode(error: unknown, codes: string[]): boolean {
  return chain(error).some((e) =>
    codes.includes(String((e as { code?: unknown }).code)),
  );
}
// R2b: pool waiters time out with a plain Error; R3a: everything else is 500.
function unavailable(error: unknown): boolean {
  return (
    databaseCode(error, [...UNAVAILABLE_SQLSTATES, 'ECONNREFUSED']) ||
    chain(error).some((e) =>
      UNAVAILABLE_MESSAGES.some((m) =>
        String((e as { message?: unknown }).message).includes(m),
      ),
    )
  );
}
// K3: only a class name plus an optional SQLSTATE — never the message, the
// stack or request content. The name is read from the prototype so an
// own-property `constructor` on a thrown object cannot spoof it.
const ERROR_KIND = /^[A-Za-z_$][\w$]{0,63}$/;
const DRIVER_CODE = /^[0-9A-Z]{1,16}$/;
function errorKind(error: unknown): string {
  const prototype =
    typeof error === 'object' && error !== null
      ? Object.getPrototypeOf(error)
      : null;
  const raw = (prototype as { constructor?: { name?: unknown } } | null)
    ?.constructor?.name;
  const name =
    typeof raw === 'string' && ERROR_KIND.test(raw) ? raw : 'Unknown';
  const { code } = pgFailure(error);
  return code !== undefined && DRIVER_CODE.test(code)
    ? `${name}:${code}`
    : name;
}
function clientStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const raw = error as { status?: unknown; statusCode?: unknown };
  const value = error instanceof HttpException ? error.getStatus() : undefined;
  for (const candidate of [value, raw.statusCode, raw.status])
    if (typeof candidate === 'number' && candidate >= 400 && candidate < 500)
      return candidate;
  return undefined;
}

export class ValidationFailure extends HttpException {
  constructor(readonly issues: { path: string; message: string }[]) {
    super('Validation failed', 400);
  }
}
@Catch()
export class SafeErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {}
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request & { id?: string }>();
    const response = http.getResponse<Response>();
    let status = 500;
    let detail: ErrorResponse['error'] = {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    };
    if (
      error instanceof Error &&
      (error.name === 'AddinInsertionError' ||
        error.name === 'AddinInsertionOutcomeError')
    ) {
      // F19 §4.8: every insertion-package failure is the identical uniform
      // rejection — the endpoint is no oracle into proposal state.
      status = 404;
      detail = {
        code:
          error.name === 'AddinInsertionOutcomeError'
            ? 'addin_insertion_outcome_unavailable'
            : 'addin_insertion_unavailable',
        message: 'Insertion unavailable',
      };
    } else if (error instanceof OrgQuotaExceededError) {
      status = 429;
      detail = {
        code: 'org_quota_exceeded',
        message:
          'Organization monthly credit limit reached. Raise the budget in Organization → Usage or contact an organization admin.',
      };
    } else if (error instanceof IdentityError) {
      status = error.status;
      detail = {
        code: error.code,
        message: error.message,
        ...(error.issues ? { issues: error.issues } : {}),
      };
    } else if (error instanceof ChatApiError) {
      status = error.status;
      detail = {
        code: error.code,
        message: SafeErrorMessages[error.code],
      };
    } else if (error instanceof z.ZodError) {
      status = 400;
      detail = {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        issues: error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: 'Invalid value',
        })),
      };
    } else if (error instanceof ValidationFailure) {
      status = 400;
      detail = {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        issues: error.issues,
      };
    } else if (invalidJson(error)) {
      status = 400;
      detail = { code: 'INVALID_JSON', message: 'Invalid JSON' };
    } else if (capacityExceeded(error)) {
      status = 503;
      detail = {
        code: 'AI_CAPACITY_EXCEEDED',
        message: SafeErrorMessages.AI_CAPACITY_EXCEEDED,
      };
    } else if (unavailable(error)) {
      // Ruling P2: the outage code depends on which dependency family the
      // route serves. Identity routes keep AUTH_UNAVAILABLE; every other
      // route (chats, runs, diagnostics, health, future) is SERVICE_UNAVAILABLE.
      status = 503;
      detail =
        routeFamily(request.originalUrl ?? request.url ?? '') === 'identity'
          ? {
              code: 'AUTH_UNAVAILABLE',
              message: 'Authentication is temporarily unavailable.',
            }
          : {
              code: 'SERVICE_UNAVAILABLE',
              message: SafeErrorMessages.SERVICE_UNAVAILABLE,
            };
    } else if (
      uniqueConflict(error) ||
      databaseCode(error, CONFLICT_SQLSTATES)
    ) {
      status = 409;
      detail = { code: 'CONFLICT', message: 'Conflict' };
    } else {
      const kept = clientStatus(error);
      if (kept) {
        status = kept;
        detail =
          kept === 404
            ? { code: 'NOT_FOUND', message: 'Not found' }
            : kept === 400
              ? { code: 'VALIDATION_ERROR', message: 'Invalid request' }
              : { code: 'REQUEST_REJECTED', message: 'Request rejected' };
      } else if (error instanceof HttpException) {
        status = error.getStatus();
      }
    }
    const id = response.getHeader('x-request-id') ?? request.id;
    this.logger.warn({
      event: 'http_request_failed',
      code: detail.code,
      ...(status >= 500 ? { errorKind: errorKind(error) } : {}),
      ...(typeof id === 'string' ? { requestId: id } : {}),
      ...(typeof request.method === 'string' ? { method: request.method } : {}),
      routeTemplate: requestRouteTemplate(request),
    });
    if (response.headersSent || response.writableEnded) {
      // The original response is already committed (SSE or an upstream manual
      // write). A second JSON write is what turned one failure into a cascade
      // of ERR_HTTP_HEADERS_SENT entries; terminate the open stream instead.
      if (!response.writableEnded && !response.destroyed) response.end();
      return;
    }
    response.status(status).json({
      error: detail,
      ...(typeof id === 'string' ? { requestId: id } : {}),
    });
  }
}
