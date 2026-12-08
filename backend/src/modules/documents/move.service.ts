import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MoveInput, MoveResult } from '@lexon/contracts';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import {
  MoveRepository,
  type MoveContainer,
  type MoveOutcome,
} from './move.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);

// F7.2 task 4 — bulk move orchestration. The service resolves the route
// container once (existence hiding: invisible container is a uniform 404,
// visible-but-insufficient role is 403), then drives one definer call per
// item inside a single tenant transaction. Per-item outcomes are collected,
// never partial-silent: every input id lands exactly once in the result, in
// input order. Each succeeded item appends its ids-only audit fact inside the
// same transaction; a hard failure rolls the whole request back, so a 200 is
// the only response under which moves persist.
@Injectable()
export class MoveService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly moves: MoveRepository,
  ) {}

  async #access(tx: never, container: MoveContainer) {
    if (container.kind === 'project')
      return this.moves.projectAccess(tx, container.projectId);
    return this.moves.libraryAccess(tx, {
      scope: container.scope,
      libraryKind: container.libraryKind,
      ownerUserId: container.ownerUserId,
    });
  }

  async #requireWrite(tx: never, container: MoveContainer) {
    const access = await this.#access(tx, container);
    if (access === 'none') throw notFound();
    const allowed =
      container.kind === 'project'
        ? access === 'owner' || access === 'editor'
        : access === 'owner';
    if (!allowed) throw forbidden();
  }

  #auditMetadata(
    container: MoveContainer,
    itemKey: 'documentId' | 'folderId',
    itemId: string,
    targetFolderId: string | null,
  ) {
    const base = { [itemKey]: itemId, targetFolderId };
    if (container.kind === 'project')
      return { ...base, projectId: container.projectId } as never;
    return {
      ...base,
      libraryScope: container.scope,
      libraryKind: container.libraryKind,
      libraryOwnerUserId: container.ownerUserId,
    } as never;
  }

  async #moveBulk(
    ctx: TenantRequestContext,
    container: MoveContainer,
    input: MoveInput,
    kind: 'document' | 'folder',
  ): Promise<MoveResult> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#requireWrite(tx as never, container);
        const succeeded: string[] = [];
        const refused: Array<{
          id: string;
          reason: Exclude<MoveOutcome, 'moved'>;
        }> = [];
        for (const id of input.ids) {
          const outcome =
            kind === 'document'
              ? await this.moves.moveDocument(tx, container, {
                  documentId: id,
                  targetFolderId: input.targetFolderId,
                })
              : await this.moves.moveFolder(tx, container, {
                  folderId: id,
                  targetFolderId: input.targetFolderId,
                });
          if (outcome === 'moved') {
            succeeded.push(id);
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type:
                kind === 'document' ? 'document.moved.v1' : 'folder.moved.v1',
              outcome: 'success',
              orgId: ctx.orgId,
              actorUserId: ctx.userId,
              metadata: this.#auditMetadata(
                container,
                kind === 'document' ? 'documentId' : 'folderId',
                id,
                input.targetFolderId,
              ),
            });
          } else {
            refused.push({ id, reason: outcome });
          }
        }
        return { succeeded, refused };
      },
    );
  }

  moveDocuments(
    ctx: TenantRequestContext,
    container: MoveContainer,
    input: MoveInput,
  ): Promise<MoveResult> {
    return this.#moveBulk(ctx, container, input, 'document');
  }

  moveFolders(
    ctx: TenantRequestContext,
    container: MoveContainer,
    input: MoveInput,
  ): Promise<MoveResult> {
    return this.#moveBulk(ctx, container, input, 'folder');
  }
}
