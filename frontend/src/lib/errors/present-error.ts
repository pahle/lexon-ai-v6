import type { ErrorAction, ErrorCategory } from '@lexon/contracts';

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
}
export interface PresentedError {
  readonly category: ErrorCategory;
  readonly code: string;
  readonly title: string;
  readonly body: string;
  readonly action: PresentedAction | null;
  readonly surface: 'state' | 'inline' | 'route';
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

// Track 0 stub: Track E replaces the bodies, not the signatures.
export function toApiFailure(error: unknown): ApiFailure {
  if (typeof error !== 'object' || error === null)
    return { code: 'INTERNAL_ERROR', status: null, transport: false };
  const record = error as Record<string, unknown>;
  const statusValue = own(record, 'status');
  const codeValue = own(record, 'code');
  const requestIdValue = own(record, 'requestId');
  const status = typeof statusValue === 'number' ? statusValue : null;
  const code = typeof codeValue === 'string' ? codeValue : 'INTERNAL_ERROR';
  if (typeof requestIdValue === 'string')
    return { code, status, requestId: requestIdValue, transport: false };
  return { code, status, transport: false };
}

// Track 0 stub: Track E replaces the bodies, not the signatures.
export function presentError(input: PresentErrorInput): PresentedError {
  const failure = toApiFailure(input.error);
  const body =
    (input.context === 'page' || input.context === 'list') && input.subject
      ? `We could not load ${input.subject}. Try again.`
      : 'We could not complete this. Try again.';
  return {
    category: 'unexpected',
    code: failure.code,
    title: 'Something went wrong',
    body,
    action: { kind: 'retry', label: 'Try again' },
    surface:
      input.context === 'route'
        ? 'route'
        : input.context === 'page' || input.context === 'list'
          ? 'state'
          : 'inline',
  };
}
