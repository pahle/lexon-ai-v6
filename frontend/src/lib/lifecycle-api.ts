import * as contracts from '@lexon/contracts';
import { ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';

async function call<T>(
  path: string,
  schema: { parse(value: unknown): T } | null,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    credentials: 'include',
    ...(init?.body ? { headers: { 'content-type': 'application/json' } } : {}),
  });
  if (notifyIdentityFallbackHint(response))
    throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
  if (!response.ok) {
    let code = 'request_failed';
    try {
      const body = (await response.json()) as { error?: { code?: string } };
      code = body.error?.code ?? code;
    } catch {
      // Keep the transport error when the envelope is unavailable.
    }
    throw Object.assign(new Error(code), { code, status: response.status });
  }
  const body = await response.json();
  return schema ? schema.parse(body) : (body as T);
}
const enc = encodeURIComponent;

export const lifecycleApi = {
  personalExports: () =>
    call('/personal-exports', contracts.PersonalExportJobPageSchema),
  requestPersonalExport: () =>
    call('/personal-exports', contracts.PersonalExportRequestResponseSchema, {
      method: 'POST',
    }),
  personalExportDownloadUrl: (exportId: string) =>
    `/api/personal-exports/${enc(exportId)}/download`,
  requestOrganizationDeletion: (
    organizationId: string,
    input: contracts.OrganizationDeletionRequest,
  ) =>
    call(
      `/organizations/${enc(organizationId)}/deletion`,
      contracts.OrganizationDeletionRequestResponseSchema,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  organizationDeletionStatus: (organizationId: string) =>
    call(
      `/organizations/${enc(organizationId)}/deletion`,
      contracts.OrganizationDeletionStatusResponseSchema,
    ),
  retentionPolicy: (organizationId: string) =>
    call(
      `/organizations/${enc(organizationId)}/retention`,
      contracts.RetentionPolicyInputSchema,
    ),
  updateRetentionPolicy: (
    organizationId: string,
    input: contracts.RetentionPolicyInput,
  ) =>
    call(
      `/organizations/${enc(organizationId)}/retention`,
      contracts.RetentionPolicyInputSchema,
      { method: 'PUT', body: JSON.stringify(input) },
    ),
  retentionWarnings: (organizationId: string) =>
    call(
      `/organizations/${enc(organizationId)}/retention/warnings`,
      contracts.RetentionWarningsResponseSchema,
    ),
  retryRetentionFailures: (organizationId: string) =>
    call(
      `/organizations/${enc(organizationId)}/retention/warnings/retry`,
      contracts.RetentionRetryResponseSchema,
      { method: 'POST' },
    ),
  legalHolds: (
    organizationId: string,
    input?: {
      projectId?: string;
      resourceType?: 'project' | 'document';
      resourceId?: string;
    },
  ) => {
    const params = new URLSearchParams();
    if (input?.projectId) params.set('projectId', input.projectId);
    if (input?.resourceType) params.set('resourceType', input.resourceType);
    if (input?.resourceId) params.set('resourceId', input.resourceId);
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return call(
      `/organizations/${enc(organizationId)}/legal-holds${suffix}`,
      contracts.LegalHoldListResponseSchema,
    );
  },
  setLegalHold: (organizationId: string, input: contracts.LegalHoldSetInput) =>
    call(`/organizations/${enc(organizationId)}/legal-holds`, null, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  liftLegalHold: (organizationId: string, legalHoldId: string) =>
    call(
      `/organizations/${enc(organizationId)}/legal-holds/${enc(legalHoldId)}`,
      null,
      { method: 'DELETE' },
    ),
};
