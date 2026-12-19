import { z } from 'zod';
import {
  CATEGORY_DEFAULT_ACTION,
  ERROR_CODE_REGISTRY,
  GENERIC_ERROR_CODES,
  SafeErrorMessages,
  STATUS_ERROR_CATEGORY,
  type ErrorAction,
  type ErrorCategory,
  type ErrorRegistryEntry,
} from '@lexon/contracts';
import { reportUnexpectedFailure } from '../sentry-client';
import { supportDestination } from '../support-config';

export type ErrorContext = 'page' | 'list' | 'inline' | 'action' | 'route';
export type ProductArea =
  | 'sharing'
  | 'documents'
  | 'library'
  | 'matters'
  | 'chats'
  | 'workflows'
  | 'skills'
  | 'tabular'
  | 'settings'
  | 'organizations'
  | 'platform'
  | 'workspace';
export interface ApiFailure {
  readonly code: string;
  readonly status: number | null;
  readonly requestId?: string | undefined;
  readonly transport: boolean;
}
export interface PresentErrorInput {
  readonly error: unknown;
  readonly context: ErrorContext;
  readonly area: ProductArea;
  readonly subject?: string | undefined;
  readonly operation?: string | undefined;
  readonly attempt?: number | undefined;
}
export interface PresentedAction {
  readonly kind: ErrorAction;
  readonly label: string;
  readonly href?: string | undefined;
}
export interface PresentedSupport {
  readonly label: string;
  readonly reference: string;
  readonly href?: string | undefined;
  readonly copyValue?: string | undefined;
  readonly area?: ProductArea | undefined;
}
export interface PresentedError {
  readonly category: ErrorCategory;
  readonly code: string;
  readonly title: string;
  readonly body: string;
  readonly action: PresentedAction | null;
  readonly surface: 'state' | 'inline' | 'route';
  readonly reference?: string | undefined;
  readonly support?: PresentedSupport | undefined;
}
/** Central feedback rule (LEX-DS-001 §5.1, spec A8). */
export const FEEDBACK_SURFACE = {
  mutationSuccess: 'toast',
  blockingFailure: 'inline',
  loadFailure: 'state',
  destructiveConfirm: 'alert-dialog',
} as const;

function own(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function errorRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === 'object' && error !== null
    ? (error as Record<string, unknown>)
    : null;
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

function safeWireMessage(code: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(SafeErrorMessages, code)
    ? SafeErrorMessages[code as keyof typeof SafeErrorMessages]
    : undefined;
}

export function toApiFailure(error: unknown): ApiFailure {
  const record = errorRecord(error);
  const codeValue = record ? own(record, 'code') : undefined;
  const statusValue = record ? own(record, 'status') : undefined;
  const requestIdValue = record ? own(record, 'requestId') : undefined;
  const transport = record ? own(record, 'transport') === true : false;
  const status =
    typeof statusValue === 'number' && Number.isFinite(statusValue)
      ? statusValue
      : null;
  const correlated =
    typeof requestIdValue === 'string' && requestIdValue.length > 0
      ? { requestId: requestIdValue }
      : {};

  if (transport)
    return {
      code: 'NETWORK_OFFLINE',
      status: null,
      ...correlated,
      transport: true,
    };
  if (typeof codeValue === 'string' && codeValue.length > 0)
    return { code: codeValue, status, ...correlated, transport: false };
  if (error instanceof z.ZodError)
    return {
      code: 'MALFORMED_RESPONSE',
      status,
      ...correlated,
      transport: false,
    };
  if (error instanceof TypeError || isAbort(error))
    return {
      code: 'NETWORK_OFFLINE',
      status: null,
      ...correlated,
      transport: true,
    };
  return {
    code: 'INTERNAL_ERROR',
    status,
    ...correlated,
    transport: false,
  };
}

type RegistryCode = keyof typeof ERROR_CODE_REGISTRY;

function registryEntry(code: string): ErrorRegistryEntry | undefined {
  return Object.prototype.hasOwnProperty.call(ERROR_CODE_REGISTRY, code)
    ? ERROR_CODE_REGISTRY[code as RegistryCode]
    : undefined;
}

function isGenericCode(code: string): boolean {
  return (GENERIC_ERROR_CODES as readonly string[]).includes(code);
}

function categoryOf(failure: ApiFailure): ErrorCategory {
  if (!isGenericCode(failure.code)) {
    const registered = registryEntry(failure.code);
    if (registered) return registered.category;
  }
  if (
    failure.status !== null &&
    Object.prototype.hasOwnProperty.call(STATUS_ERROR_CATEGORY, failure.status)
  )
    return STATUS_ERROR_CATEGORY[failure.status] ?? 'unexpected';
  return 'unexpected';
}

const titles: Record<ErrorCategory, string> = {
  validation: 'Check the highlighted fields',
  unauthenticated: 'Sign in again',
  forbidden: 'No access',
  not_found: 'Not found',
  conflict: 'Changed while you were working',
  quota: 'Usage limit reached',
  capacity: 'Busy right now',
  offline: 'You are offline',
  unavailable: 'Service temporarily unavailable',
  unexpected: 'Something went wrong',
};

function categoryBody(category: ErrorCategory, failure: ApiFailure): string {
  const wire = safeWireMessage(failure.code);
  if (wire) return wire;
  switch (category) {
    case 'validation':
      return 'Some information needs correction. Correct the highlighted fields, then try again.';
    case 'unauthenticated':
      return 'Your session has expired. Sign in again to continue.';
    case 'forbidden':
      return 'You do not have access. Ask the owner or an admin for access.';
    case 'not_found':
      return 'The requested item could not be found. It may have been moved or removed.';
    case 'conflict':
      return 'Something changed while you were working. Refresh and try again.';
    case 'quota':
      return 'This workspace reached its usage limit. Ask an admin to raise the limit.';
    case 'capacity':
      return 'The service is busy. Wait a moment, then try again.';
    case 'offline':
      return 'You are offline. Check your connection. Reconnect, then try again.';
    case 'unavailable':
      return 'Service temporarily unavailable. Please try again.';
    case 'unexpected':
      return 'We could not complete this. Try again.';
  }
}

const actionLabels: Record<ErrorAction, string> = {
  correct_input: 'Correct the highlighted fields',
  retry: 'Try again',
  refresh: 'Refresh',
  wait: 'Wait, then try again',
  reconnect: 'Reconnect and try again',
  sign_in: 'Sign in again',
  verify_identity: 'Verify your identity',
  request_access: 'Ask for access',
  contact_admin: 'Contact an admin',
  contact_support: 'Contact support',
  go_back: 'Go to workspace',
};

function presentedAction(kind: ErrorAction): PresentedAction {
  const label = actionLabels[kind];
  if (kind === 'sign_in') return { kind, label, href: '/sign-in' };
  if (kind === 'verify_identity') return { kind, label, href: '/two-factor' };
  if (kind === 'go_back') return { kind, label, href: '/workspace' };
  return { kind, label };
}

function bodyFor(
  input: PresentErrorInput,
  category: ErrorCategory,
  failure: ApiFailure,
): string {
  const base = categoryBody(category, failure);
  const subject = input.subject?.trim();
  if (
    input.operation === 'save' &&
    (category === 'unavailable' || category === 'unexpected')
  )
    return `We could not save ${subject || 'your changes'}. Your changes are still here. Try again.`;
  const loadContext =
    input.context === 'page' ||
    input.context === 'list' ||
    input.context === 'route';
  if (loadContext && subject) {
    if (category === 'forbidden')
      return `You do not have access to ${subject}. Ask the owner or an admin for access.`;
    if (category === 'unauthenticated')
      return `We could not load ${subject} because your session expired. Sign in again to continue.`;
    if (category === 'not_found')
      return `${subject} could not be found. It may have been moved or removed.`;
    if (category === 'unexpected')
      return `We could not load ${subject}. Try again.`;
    return `We could not load ${subject}. ${base}`;
  }
  return base;
}

function supportFor(
  input: PresentErrorInput,
  failure: ApiFailure,
  category: ErrorCategory,
): PresentedSupport | undefined {
  const repeated =
    (category === 'unavailable' || category === 'unexpected') &&
    (input.attempt ?? 1) >= 2;
  const unexpectedAction =
    category === 'unexpected' && input.context === 'action';
  if ((!repeated && !unexpectedAction) || !failure.requestId) return undefined;
  const destination = supportDestination();
  return {
    label: destination.label,
    reference: failure.requestId.slice(0, 8).toUpperCase(),
    copyValue: failure.requestId,
    href: destination.href,
    area: input.area,
  };
}

export function presentError(input: PresentErrorInput): PresentedError {
  const failure = toApiFailure(input.error);
  const category = categoryOf(failure);
  const registered = isGenericCode(failure.code)
    ? undefined
    : registryEntry(failure.code);
  const actionKind = registered?.action ?? CATEGORY_DEFAULT_ACTION[category];
  if (category === 'unexpected')
    reportUnexpectedFailure({
      error: input.error,
      code: failure.code,
      status: failure.status,
      requestId: failure.requestId,
      area: input.area,
      operation: input.operation ?? input.context,
    });
  const support = supportFor(input, failure, category);
  return {
    category,
    code: failure.code,
    title: titles[category],
    body: bodyFor(input, category, failure),
    action: presentedAction(actionKind),
    reference: support?.reference,
    support,
    surface:
      input.context === 'route'
        ? 'route'
        : input.context === 'page' || input.context === 'list'
          ? 'state'
          : 'inline',
  };
}
