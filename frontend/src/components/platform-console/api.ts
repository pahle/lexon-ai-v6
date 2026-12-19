import type { z } from 'zod';
import {
  AccountInvitationInputSchema,
  AccountInvitationSchema,
  AccountInvitationsPageSchema,
  IdentityErrorResponseSchema,
  PlatformAccountDetailSchema,
  PlatformAccountsPageSchema,
  PlatformMembersPageSchema,
  PlatformOrganizationDetailSchema,
  PlatformOrganizationsPageSchema,
  UuidSchema,
  type AccountInvitation,
} from '@lexon/contracts';
import { IdentityClientError } from '../../lib/identity-client';
import type { ErrorCorrelation } from '../../lib/request-json';

type Issue = { path: string; message: string };

/** An identity client error that also carries the server's field issues. */
export class PlatformApiError extends IdentityClientError {
  constructor(
    code: string,
    status: number | null,
    readonly issues: Issue[] = [],
    metadata: ErrorCorrelation = {},
  ) {
    super(code, status, metadata);
  }
}

function correlation(requestId: string | null): ErrorCorrelation {
  return requestId === null ? {} : { requestId };
}

async function call<T>(
  path: string,
  schema: z.ZodType<T> | null,
  init?: { method: string; body?: unknown },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api' + path, {
      method: init?.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      ...(init?.body !== undefined
        ? {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(init.body),
          }
        : {}),
    });
  } catch {
    throw new PlatformApiError('NETWORK_OFFLINE', null, [], {
      transport: true,
    });
  }
  if (!response.ok) {
    const headerRequestId = response.headers.get('x-request-id');
    let code = 'MALFORMED_RESPONSE';
    let requestId = headerRequestId;
    let issues: Issue[] = [];
    try {
      const parsed = IdentityErrorResponseSchema.safeParse(
        await response.json(),
      );
      if (parsed.success) {
        code = parsed.data.error.code;
        requestId = parsed.data.requestId ?? headerRequestId;
        issues = parsed.data.error.issues ?? [];
      }
    } catch {
      /* Fixed safe fallback for malformed error bodies. */
    }
    throw new PlatformApiError(
      code,
      response.status,
      issues,
      correlation(requestId),
    );
  }
  if (!schema) return undefined as T;
  try {
    return schema.parse(await response.json());
  } catch {
    throw new PlatformApiError(
      'MALFORMED_RESPONSE',
      response.status,
      [],
      correlation(response.headers.get('x-request-id')),
    );
  }
}

function search(params: Record<string, string | string[] | number>) {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    for (const v of [value].flat())
      if (v !== '' && !(Array.isArray(value) && !value.length))
        out.append(key, String(v));
  return out.size ? `?${out}` : '';
}

export type ListParams = Record<string, string | string[] | number>;

export const platformConsoleApi = {
  listAccounts: (params: ListParams) =>
    call('/platform/accounts' + search(params), PlatformAccountsPageSchema),
  listInvitations: (params: ListParams) =>
    call(
      '/platform/account-invitations' + search(params),
      AccountInvitationsPageSchema,
    ),
  invite: (input: unknown): Promise<AccountInvitation> =>
    call('/platform/account-invitations', AccountInvitationSchema, {
      method: 'POST',
      body: AccountInvitationInputSchema.parse(input),
    }),
  listOrganizations: (params: ListParams) =>
    call(
      '/platform/organizations' + search(params),
      PlatformOrganizationsPageSchema,
    ),
  account: (id: string) =>
    call(
      `/platform/accounts/${UuidSchema.parse(id)}`,
      PlatformAccountDetailSchema,
    ),
  organization: (id: string) =>
    call(
      `/platform/organizations/${UuidSchema.parse(id)}`,
      PlatformOrganizationDetailSchema,
    ),
  members: (id: string, params: ListParams) =>
    call(
      `/platform/organizations/${UuidSchema.parse(id)}/members` +
        search(params),
      PlatformMembersPageSchema,
    ),
  setDisabled: (id: string, disabled: boolean) =>
    call<void>(`/platform/users/${UuidSchema.parse(id)}/disabled`, null, {
      method: 'PATCH',
      body: { disabled },
    }),
  revokeSessions: (id: string) =>
    call<void>(
      `/platform/accounts/${UuidSchema.parse(id)}/sessions/revoke`,
      null,
      { method: 'POST' },
    ),
  sendVerification: (id: string) =>
    call<void>(
      `/platform/accounts/${UuidSchema.parse(id)}/verification-email`,
      null,
      { method: 'POST' },
    ),
  resend: (id: string) =>
    call<void>(
      `/platform/account-invitations/${UuidSchema.parse(id)}/resend`,
      null,
      { method: 'POST' },
    ),
  cancel: (id: string) =>
    call<void>(`/platform/account-invitations/${UuidSchema.parse(id)}`, null, {
      method: 'DELETE',
    }),
};
