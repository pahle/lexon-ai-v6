export type ShareRole = 'viewer' | 'editor';
export interface SharePerson {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
}
export interface ShareGrant extends SharePerson {
  readonly role: ShareRole | 'read-only';
  readonly restriction?: string | undefined;
}
export interface ShareVisibilityCapability {
  readonly value: 'private' | 'organization';
  readonly organizationDisabledReason?: string | undefined;
}
export interface ShareAdapter {
  readonly resourceKey: string;
  readonly noun: 'chat' | 'workflow' | 'skill' | 'tabular review';
  readonly title: string;
  readonly explanation: string;
  readonly roles: readonly ShareRole[];
  readonly owner: SharePerson | null;
  list(
    signal?: AbortSignal,
  ): Promise<{ grants: ShareGrant[]; visibility?: ShareVisibilityCapability }>;
  add(userId: string, role: ShareRole | null): Promise<void>;
  setRole?(userId: string, role: ShareRole): Promise<void>;
  remove(userId: string): Promise<void>;
  setVisibility?(value: 'private' | 'organization'): Promise<void>;
}

export function shareOwnerFromIdentity(
  identity:
    { user: { id: string; name: string; email: string } } | null | undefined,
): SharePerson | null {
  if (
    !identity ||
    typeof identity.user.name !== 'string' ||
    typeof identity.user.email !== 'string'
  )
    return null;
  return {
    userId: identity.user.id,
    name: identity.user.name,
    email: identity.user.email,
  };
}
