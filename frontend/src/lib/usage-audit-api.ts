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
      // Keep the transport error code when the envelope is unavailable.
    }
    throw Object.assign(new Error(code), { code, status: response.status });
  }
  const body = await response.json();
  return schema ? schema.parse(body) : (body as T);
}
const enc = encodeURIComponent;
export const usageAuditApi = {
  usage: () =>
    call('/organizations/active/usage', contracts.UsageSummarySchema),
  setLimit: (monthlyCreditLimit: string | null) =>
    call('/organizations/active/usage/limit', contracts.UsageSummarySchema, {
      method: 'PATCH',
      body: JSON.stringify({ monthlyCreditLimit }),
    }),
  personalAudit: (query = '') =>
    call(`/audit/me${query}`, contracts.AuditEventPageSchema),
  organizationAudit: (organizationId: string, query = '') =>
    call(
      `/organizations/${enc(organizationId)}/audit${query}`,
      contracts.AuditEventPageSchema,
    ),
  actors: (organizationId: string, q: string) =>
    call(
      `/organizations/${enc(organizationId)}/audit/actors?q=${enc(q)}`,
      contracts.AuditActorPageSchema,
    ),
  requestExport: (input: {
    scope: 'personal' | 'organization';
    filters?: Record<string, unknown>;
  }) =>
    call('/audit/exports', contracts.AuditExportJobSchema, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  exports: () => call('/audit/exports', contracts.AuditExportJobPageSchema),
};
