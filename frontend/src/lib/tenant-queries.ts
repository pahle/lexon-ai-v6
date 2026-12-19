import type { QueryClient } from '@tanstack/react-query';
import type { OrganizationSummary } from '@lexon/contracts';
export async function transitionTenant(
  client: QueryClient,
  next: OrganizationSummary,
): Promise<void> {
  const families = [
    ...new Set(
      client
        .getQueryCache()
        .findAll()
        .map((query) => query.queryKey[0])
        .filter(
          (family): family is string =>
            typeof family === 'string' &&
            !(GLOBAL_QUERY_FAMILIES as readonly string[]).includes(family),
        ),
    ),
  ];
  for (const family of families)
    await client.cancelQueries({ queryKey: [family] });
  for (const family of families) client.removeQueries({ queryKey: [family] });
  client.setQueryData(['active-organization'], next);
}

export function isTenantScopeCurrent(
  client: QueryClient,
  scope: { readonly orgId: string; readonly userId: string },
): boolean {
  const identity = client.getQueryData<{
    readonly user?: { readonly id?: string };
    readonly organization?: { readonly id?: string };
  }>(['identity']);
  const activeOrganization = client.getQueryData<{ readonly id?: string }>([
    'active-organization',
  ]);
  return (
    identity?.user?.id === scope.userId &&
    identity.organization?.id === scope.orgId &&
    (!activeOrganization || activeOrganization.id === scope.orgId)
  );
}

export type TenantScope = { readonly orgId: string; readonly userId: string };
/** Query families that are not tenant-dependent (LEX-ARC-001 §3.7). */
export const GLOBAL_QUERY_FAMILIES = [
  'identity',
  'active-organization',
  'account',
  'organizations',
  'platform',
] as const;
/** Tenant-dependent keys: ['tenant', orgId, domain, userId, ...rest]. */
export function tenantKey<const Rest extends readonly unknown[]>(
  scope: TenantScope,
  domain: string,
  ...rest: Rest
) {
  return ['tenant', scope.orgId, domain, scope.userId, ...rest] as const;
}
