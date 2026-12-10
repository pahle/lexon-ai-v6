import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { MemoryRepository, type MemoryScopeKey } from './memory.repository.js';

/** The run-bound chat facts behind the F9 audience matrix. Queries run under
 * the initiator's tenant claims; project access and memory row visibility stay
 * backed by RLS while these plain F6-table counts resolve the audience shape. */
export interface MemoryRunAudience {
  readonly chatId: string;
  readonly initiatingUserId: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly organizationKind: string;
  readonly activeShareCount: number;
  readonly projectMemberCount: number;
  readonly projectAccess: 'owner' | 'editor' | 'viewer' | 'none';
}

const repository = new MemoryRepository();

export async function readMemoryRunAudience(
  tx: TenantSession,
  runId: string,
): Promise<MemoryRunAudience | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    chat_id: string;
    initiating_user_id: string;
    project_id: string | null;
    project_name: string | null;
    organization_kind: string;
    active_share_count: number;
    project_member_count: number;
    project_access: 'owner' | 'editor' | 'viewer' | 'none';
  }>(
    `SELECT c.id AS chat_id,
            r.initiating_user_id,
            c.project_id,
            p.name AS project_name,
            o.kind AS organization_kind,
            (SELECT count(*)::int FROM app.chat_shares share
              WHERE share.org_id=c.org_id AND share.chat_id=c.id) AS active_share_count,
            CASE WHEN p.id IS NULL THEN 0
              ELSE (1+(
                SELECT count(*) FROM app.project_members member
                 WHERE member.org_id=p.org_id AND member.project_id=p.id
                   AND member.user_id<>p.owner_user_id
              ))::int END AS project_member_count,
            CASE WHEN p.id IS NULL THEN 'none'
              ELSE ops.lexon_project_access(p.org_id,p.id,$3)
            END AS project_access
       FROM app.ai_runs r
       JOIN app.chats c ON c.org_id=r.org_id
         AND c.id::text=r.resolved_config->'resourceIds'->>0
       JOIN auth.organization o ON o.id=r.org_id
       LEFT JOIN app.projects p ON p.org_id=c.org_id AND p.id=c.project_id
      WHERE r.org_id=$1 AND r.id=$2`,
    [ctx.orgId, runId, ctx.userId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    chatId: row.chat_id,
    initiatingUserId: row.initiating_user_id,
    projectId: row.project_id,
    projectName: row.project_name,
    organizationKind: row.organization_kind,
    activeShareCount: row.active_share_count,
    projectMemberCount: row.project_member_count,
    projectAccess: row.project_access,
  };
}

export function memoryScopeKey(
  audience: MemoryRunAudience,
  scope: 'user' | 'project',
): MemoryScopeKey | null {
  if (scope === 'user')
    return { scope: 'user', userId: audience.initiatingUserId };
  return audience.projectId
    ? { scope: 'project', projectId: audience.projectId }
    : null;
}

export async function memoryEnabled(
  tx: TenantSession,
  key: MemoryScopeKey,
): Promise<boolean> {
  return (await repository.settings(tx, key))?.enabled ?? true;
}

/** User memory is private enough to inject/propose only in an unshared
 * standalone chat or an unshared solo matter in a personal workspace. */
export function userMemoryAudienceAllowed(
  audience: MemoryRunAudience,
): boolean {
  if (audience.activeShareCount !== 0) return false;
  if (audience.projectId === null) return true;
  return (
    audience.organizationKind === 'personal' &&
    audience.projectMemberCount === 1 &&
    audience.projectAccess !== 'none'
  );
}

export function matterMemoryReadAllowed(audience: MemoryRunAudience): boolean {
  return audience.projectId !== null && audience.projectAccess !== 'none';
}

export function matterMemoryWriteAllowed(audience: MemoryRunAudience): boolean {
  return (
    audience.projectId !== null &&
    (audience.projectAccess === 'owner' || audience.projectAccess === 'editor')
  );
}
