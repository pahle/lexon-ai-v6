import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

// F7.2 task 4 — move repository. Thin definer client: the SECURITY DEFINER
// pair owns every rule (container equality, access recheck, cycles, depth,
// lock order); this layer only binds the tenant session claims and the route
// container quadruple.

export type MoveContainer =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      ownerUserId: string | null;
    };

export type MoveOutcome =
  | 'moved'
  | 'not_found'
  | 'forbidden'
  | 'target_not_accessible'
  | 'move_cross_container'
  | 'folder_depth_exceeded'
  | 'move_cycle';

function containerArguments(container: MoveContainer): unknown[] {
  if (container.kind === 'project')
    return [container.projectId, null, null, null];
  return [null, container.scope, container.libraryKind, container.ownerUserId];
}

const OUTCOMES = new Set<string>([
  'moved',
  'not_found',
  'forbidden',
  'target_not_accessible',
  'move_cross_container',
  'folder_depth_exceeded',
  'move_cycle',
]);

export class MoveRepository {
  async projectAccess(
    tx: TenantSession,
    projectId: string,
  ): Promise<'owner' | 'editor' | 'viewer' | 'none'> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      access: 'owner' | 'editor' | 'viewer' | 'none';
    }>('SELECT ops.lexon_project_access($1,$2,$3) AS access', [
      ctx.orgId,
      projectId,
      ctx.userId,
    ]);
    return result.rows[0]?.access ?? 'none';
  }

  async libraryAccess(
    tx: TenantSession,
    input: {
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      ownerUserId: string | null;
    },
  ): Promise<'owner' | 'viewer' | 'none'> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ access: 'owner' | 'viewer' | 'none' }>(
      'SELECT ops.lexon_library_access($1,$2,$3,$4,$5) AS access',
      [
        ctx.orgId,
        input.scope,
        input.libraryKind,
        input.ownerUserId,
        ctx.userId,
      ],
    );
    return result.rows[0]?.access ?? 'none';
  }

  async moveDocument(
    tx: TenantSession,
    container: MoveContainer,
    input: { documentId: string; targetFolderId: string | null },
  ): Promise<MoveOutcome> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return 'not_found';
    const result = await client.query<{ outcome: string }>(
      'SELECT ops.document_move($1,$2,$3,$4,$5,$6,$7,$8) AS outcome',
      [
        ctx.orgId,
        ctx.userId,
        ...containerArguments(container),
        input.documentId,
        input.targetFolderId,
      ],
    );
    const outcome = result.rows[0]?.outcome ?? 'not_found';
    return (OUTCOMES.has(outcome) ? outcome : 'not_found') as MoveOutcome;
  }

  async moveFolder(
    tx: TenantSession,
    container: MoveContainer,
    input: { folderId: string; targetFolderId: string | null },
  ): Promise<MoveOutcome> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return 'not_found';
    const result = await client.query<{ outcome: string }>(
      'SELECT ops.folder_move($1,$2,$3,$4,$5,$6,$7,$8) AS outcome',
      [
        ctx.orgId,
        ctx.userId,
        ...containerArguments(container),
        input.folderId,
        input.targetFolderId,
      ],
    );
    const outcome = result.rows[0]?.outcome ?? 'not_found';
    return (OUTCOMES.has(outcome) ? outcome : 'not_found') as MoveOutcome;
  }
}
