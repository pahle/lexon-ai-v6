import { z } from 'zod';
import * as contracts from '@lexon/contracts';
import type { IdentityApi } from '@lexon/contracts';
import { parseJsonResponse, requestJson } from './request-json';
import type { ErrorCorrelation } from './request-json';
export const IDENTITY_FALLBACK_HINT_EVENT =
  'lexon:identity-fallback-hint' as const;
export type IdentityFallbackReason =
  'membership_removed' | 'selection_repaired';
const identityFallbackReasons = new Set<IdentityFallbackReason>([
  'membership_removed',
  'selection_repaired',
]);

function fallbackReasonFromHeader(value: string | null) {
  return value && identityFallbackReasons.has(value as IdentityFallbackReason)
    ? (value as IdentityFallbackReason)
    : undefined;
}

export function publishIdentityFallbackHint(
  reason: IdentityFallbackReason,
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(IDENTITY_FALLBACK_HINT_EVENT, { detail: { reason } }),
  );
}

export function notifyIdentityFallbackHint(
  response: Response,
): IdentityFallbackReason | undefined {
  const reason = fallbackReasonFromHeader(
    response.headers.get('x-lexon-fallback-reason'),
  );
  if (reason) publishIdentityFallbackHint(reason);
  return reason;
}

export const SLUG_TAKEN_MESSAGE =
  'That team slug is already taken. Choose another.';
export class IdentityClientError extends Error {
  readonly requestId?: string;
  readonly transport?: true;

  constructor(
    readonly code: string,
    readonly status: number | null,
    metadata: ErrorCorrelation = {},
  ) {
    super(
      code === 'NETWORK_OFFLINE'
        ? 'You are offline. Check your connection and try again.'
        : status === 503
          ? 'Service temporarily unavailable.'
          : status === 401
            ? 'Sign in to continue.'
            : 'Unable to complete the request.',
    );
    if (metadata.requestId !== undefined) this.requestId = metadata.requestId;
    if (metadata.transport !== undefined) this.transport = metadata.transport;
  }
}

function correlation(requestId: string | null): ErrorCorrelation {
  return requestId === null ? {} : { requestId };
}
interface ClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
}
export function createIdentityClient(options: ClientOptions): IdentityApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Identity API must use the same origin');
  return buildIdentityClient(options);
}
export function buildIdentityClient(
  options: ClientOptions,
  serverCookie?: string,
): IdentityApi {
  const base = options.baseUrl.replace(/\/$/, '');
  const page = (value: unknown) =>
    contracts.PaginationSchema.partial().parse(value ?? {});
  const id = (value: string) => contracts.UuidSchema.parse(value);
  async function call<T>(
    path: string,
    schema: z.ZodType<T> | null,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      {
        fetch: options.fetch,
        method,
        body,
        headers: serverCookie ? { cookie: serverCookie } : {},
      },
      () =>
        new IdentityClientError('NETWORK_OFFLINE', null, { transport: true }),
    );
    if (
      path !== '/identity' &&
      !serverCookie &&
      typeof window !== 'undefined'
    ) {
      notifyIdentityFallbackHint(response);
    }
    if (!response.ok) {
      const headerRequestId = response.headers.get('x-request-id');
      let code = 'MALFORMED_RESPONSE';
      let requestId = headerRequestId;
      try {
        const data = (await response.json()) as unknown;
        const parsed = contracts.IdentityErrorResponseSchema.safeParse(data);
        if (parsed.success) {
          code = parsed.data.error.code;
          requestId = parsed.data.requestId ?? headerRequestId;
        }
      } catch {
        /* Use the fixed safe malformed-response fallback. */
      }
      throw new IdentityClientError(
        code,
        response.status,
        correlation(requestId),
      );
    }
    return parseJsonResponse(
      response,
      schema,
      () =>
        new IdentityClientError(
          'MALFORMED_RESPONSE',
          response.status,
          correlation(response.headers.get('x-request-id')),
        ),
    );
  }
  const withPage = (path: string, input: unknown) => {
    const inputPage = page(input);
    const query = new URLSearchParams();
    if (inputPage.limit !== undefined)
      query.set('limit', String(inputPage.limit));
    if (inputPage.cursor) query.set('cursor', inputPage.cursor);
    return path + (query.size ? '?' + query : '');
  };
  const org = (value: string) => `/organizations/${id(value)}`;
  const invite = (value: string) => `/invitations/${id(value)}`;
  const provisioning = (value: string) => `/platform/provisioning/${id(value)}`;
  return {
    identity: () => call('/identity', contracts.IdentitySummarySchema),
    profile: () => call('/identity/profile', contracts.SafeProfileSchema),
    updateProfile: (input) =>
      call(
        '/identity/profile',
        contracts.SafeProfileSchema,
        'PATCH',
        contracts.ProfileInputSchema.parse(input),
      ),
    completeOnboarding: () =>
      call('/identity/onboarding/complete', null, 'POST'),
    security: () => call('/identity/security', contracts.SecurityStateSchema),
    deleteAccount: () =>
      call(
        '/identity/security/deletion',
        contracts.AccountDeletionRequestResponseSchema,
        'POST',
        contracts.AccountDeletionRequestSchema.parse({
          confirmIrreversible: true,
        }),
      ),
    accountDeletionStatus: () =>
      call(
        '/identity/security/deletion',
        contracts.AccountDeletionStatusResponseSchema,
      ),
    reauthenticate: (input) =>
      call(
        '/identity/security/reauthenticate',
        null,
        'POST',
        contracts.ReauthenticateInputSchema.parse(input),
      ),
    listSessions: () =>
      call('/identity/sessions', z.array(contracts.OwnSessionSummarySchema)),
    revokeSession: (sessionId) =>
      call(`/identity/sessions/${id(sessionId)}`, null, 'DELETE'),
    listOrganizations: (input) =>
      call(
        withPage('/organizations', input),
        contracts.pageSchema(contracts.OrganizationSummarySchema),
      ),
    createOrganization: async (input) =>
      call(
        '/organizations',
        contracts.OrganizationSummarySchema,
        'POST',
        contracts.CreateOrganizationInputSchema.parse(input),
      ),
    switchOrganization: (organizationId) =>
      call('/organizations/active', contracts.SwitchResultSchema, 'POST', {
        organizationId: id(organizationId),
      }),
    updateOrganization: (organizationId, input) =>
      call(
        org(organizationId) + '/settings',
        contracts.OrganizationSummarySchema,
        'PATCH',
        contracts.OrganizationSettingsInputSchema.parse(input),
      ),
    listMembers: (organizationId, input) =>
      call(
        withPage(org(organizationId) + '/members', input),
        contracts.pageSchema(contracts.MemberSummarySchema),
      ),
    changeMemberRole: (organizationId, memberId, role) =>
      call(
        org(organizationId) + `/members/${id(memberId)}`,
        contracts.MemberSummarySchema,
        'PATCH',
        { role: contracts.OrgRoleSchema.parse(role) },
      ),
    removeMember: (organizationId, memberId) =>
      call(org(organizationId) + `/members/${id(memberId)}`, null, 'DELETE'),
    leaveOrganization: (organizationId) =>
      call(org(organizationId) + '/leave', null, 'POST'),
    listOrganizationInvitations: (organizationId, input) =>
      call(
        withPage(org(organizationId) + '/invitations', input),
        contracts.pageSchema(contracts.InvitationSummarySchema),
      ),
    createInvitation: (organizationId, input) =>
      call(
        org(organizationId) + '/invitations',
        contracts.InvitationSummarySchema,
        'POST',
        contracts.InvitationInputSchema.parse(input),
      ),
    listMyInvitations: (input) =>
      call(
        withPage('/identity/invitations', input),
        contracts.pageSchema(contracts.InvitationSummarySchema),
      ),
    resendInvitation: (invitationId) =>
      call(
        invite(invitationId) + '/resend',
        contracts.InvitationSummarySchema,
        'POST',
      ),
    cancelInvitation: (invitationId) =>
      call(invite(invitationId) + '/cancel', null, 'POST'),
    declineInvitation: (invitationId) =>
      call(invite(invitationId) + '/decline', null, 'POST'),
    acceptInvitation: (invitationId) =>
      call(
        invite(invitationId) + '/accept',
        contracts.InvitationAcceptanceSchema,
        'POST',
      ),
    createProvisioning: (input) =>
      call(
        '/platform/provisioning',
        contracts.ProvisioningSummarySchema,
        'POST',
        contracts.ProvisioningInputSchema.parse(input),
      ),
    resendOwnerInvitation: (organizationId) =>
      call(
        provisioning(organizationId) + '/resend',
        contracts.ProvisioningSummarySchema,
        'POST',
      ),
    replaceOwnerEmail: (organizationId, input) =>
      call(
        provisioning(organizationId) + '/owner-email',
        contracts.ProvisioningSummarySchema,
        'PATCH',
        { ownerEmail: contracts.EmailAddressSchema.parse(input.email) },
      ),
    cancelProvisioning: (organizationId) =>
      call(provisioning(organizationId), null, 'DELETE'),
    setAccountDisabled: (userId, disabled) =>
      call(`/platform/users/${id(userId)}/disabled`, null, 'PATCH', {
        disabled: z.boolean().parse(disabled),
      }),
  };
}
