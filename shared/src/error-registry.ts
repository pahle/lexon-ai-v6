import { z } from 'zod';
import type { IdentityErrorCode } from './auth.js';
import type { SafeErrorCode } from './error.js';

export const ErrorCategorySchema = z.enum([
  'validation',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'quota',
  'capacity',
  'offline',
  'unavailable',
  'unexpected',
]);
export type ErrorCategory = z.infer<typeof ErrorCategorySchema>;
export const ErrorActionSchema = z.enum([
  'correct_input',
  'retry',
  'refresh',
  'wait',
  'reconnect',
  'sign_in',
  'verify_identity',
  'request_access',
  'contact_admin',
  'contact_support',
  'go_back',
]);
export type ErrorAction = z.infer<typeof ErrorActionSchema>;
/** Produced by clients, never by the server. */
export const ClientErrorCodeSchema = z.enum([
  'NETWORK_OFFLINE',
  'MALFORMED_RESPONSE',
]);
export type ClientErrorCode = z.infer<typeof ClientErrorCodeSchema>;
/** Codes whose meaning comes from the HTTP status (SafeErrorFilter fallbacks). */
export const GENERIC_ERROR_CODES = [
  'REQUEST_REJECTED',
  'INTERNAL_ERROR',
] as const;
export type GenericErrorCode = (typeof GENERIC_ERROR_CODES)[number];
export type RegisteredErrorCode =
  | Exclude<IdentityErrorCode | SafeErrorCode, GenericErrorCode>
  | 'org_quota_exceeded'
  | 'addin_insertion_unavailable'
  | 'addin_insertion_outcome_unavailable'
  | 'addin_upgrade_required'
  | ClientErrorCode;
export interface ErrorRegistryEntry {
  readonly category: ErrorCategory;
  /** Overrides CATEGORY_DEFAULT_ACTION. */
  readonly action?: ErrorAction;
}
export const ERROR_CODE_REGISTRY = {
  AUTH_REQUIRED: { category: 'unauthenticated' },
  AUTH_EMAIL_VERIFICATION_REQUIRED: {
    category: 'unauthenticated',
    action: 'verify_identity',
  },
  AUTH_2FA_REQUIRED: {
    category: 'unauthenticated',
    action: 'verify_identity',
  },
  AUTH_REAUTH_REQUIRED: {
    category: 'unauthenticated',
    action: 'verify_identity',
  },
  AUTH_RATE_LIMITED: { category: 'capacity' },
  AUTH_UNAVAILABLE: { category: 'unavailable' },
  ORG_MEMBERSHIP_REQUIRED: { category: 'forbidden' },
  ORG_LAST_OWNER: { category: 'conflict', action: 'correct_input' },
  ORG_FORBIDDEN: { category: 'forbidden' },
  LEGAL_HOLD_ACTIVE: { category: 'forbidden', action: 'contact_admin' },
  ORG_STATE_CHANGED: { category: 'conflict' },
  ORG_SLUG_TAKEN: { category: 'validation' },
  NOT_FOUND: { category: 'not_found' },
  PLATFORM_SELF_ACTION: { category: 'validation' },
  PLATFORM_LAST_ADMINISTRATOR: {
    category: 'conflict',
    action: 'correct_input',
  },
  PLATFORM_ALREADY_VERIFIED: { category: 'conflict' },
  PLATFORM_INVITATION_CONFLICT: { category: 'conflict' },
  STREAM_UNAVAILABLE: { category: 'unavailable' },
  VALIDATION_ERROR: { category: 'validation' },
  CONFLICT: { category: 'conflict' },
  EXPORT_ACTIVE: { category: 'conflict', action: 'wait' },
  ORGANIZATION_DELETION_ACTIVE: { category: 'conflict', action: 'wait' },
  ACCOUNT_SOLE_TEAM_OWNER: { category: 'conflict', action: 'correct_input' },
  folder_depth_exceeded: { category: 'validation' },
  INVALID_JSON: { category: 'unexpected' },
  AI_BUDGET_EXCEEDED: { category: 'quota' },
  AI_ATTEMPT_LIMIT: { category: 'unexpected' },
  AI_ITERATION_LIMIT: { category: 'unexpected' },
  AI_ACCESS_REVOKED: { category: 'forbidden', action: 'refresh' },
  AI_MODEL_FORBIDDEN: { category: 'forbidden', action: 'contact_admin' },
  AI_PROVIDER_UNAVAILABLE: { category: 'unavailable' },
  AI_PROVIDER_AUTH: { category: 'unavailable' },
  AI_INVALID_TOOL: { category: 'unexpected' },
  AI_TOOL_TIMEOUT: { category: 'unavailable' },
  AI_TOOL_OUTCOME_UNKNOWN: { category: 'unexpected' },
  AI_CAPACITY_EXCEEDED: { category: 'capacity' },
  AI_OUTPUT_LIMIT: { category: 'unexpected' },
  AI_INTERNAL: { category: 'unexpected' },
  CHAT_CONFLICT: { category: 'conflict', action: 'wait' },
  CHAT_NOT_FOUND: { category: 'not_found' },
  CHAT_SEARCH_TIMEOUT: { category: 'validation' },
  SERVICE_UNAVAILABLE: { category: 'unavailable' },
  org_quota_exceeded: { category: 'quota' },
  addin_insertion_unavailable: { category: 'not_found' },
  addin_insertion_outcome_unavailable: { category: 'not_found' },
  addin_upgrade_required: { category: 'conflict' },
  NETWORK_OFFLINE: { category: 'offline' },
  MALFORMED_RESPONSE: { category: 'unexpected' },
} as const satisfies Record<RegisteredErrorCode, ErrorRegistryEntry>;
export const STATUS_ERROR_CATEGORY: Readonly<Record<number, ErrorCategory>> = {
  400: 'validation',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  410: 'not_found',
  412: 'conflict',
  413: 'validation',
  422: 'validation',
  429: 'capacity',
  502: 'unavailable',
  503: 'unavailable',
  504: 'unavailable',
};
export const CATEGORY_DEFAULT_ACTION = {
  validation: 'correct_input',
  unauthenticated: 'sign_in',
  forbidden: 'request_access',
  not_found: 'go_back',
  conflict: 'refresh',
  quota: 'contact_admin',
  capacity: 'wait',
  offline: 'reconnect',
  unavailable: 'retry',
  unexpected: 'retry',
} as const satisfies Record<ErrorCategory, ErrorAction>;
