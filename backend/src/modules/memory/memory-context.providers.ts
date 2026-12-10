import { Injectable } from '@nestjs/common';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import {
  MEMORY_CONTEXT_BUDGET_BYTES,
  MEMORY_MATTER_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
} from './memory-constants.js';
import type { ContextPiece, ContextProvider } from '../chat/index.js';
import {
  matterMemoryReadAllowed,
  memoryEnabled,
  memoryScopeKey,
  readMemoryRunAudience,
  userMemoryAudienceAllowed,
  type MemoryRunAudience,
} from './memory-audience.js';
import { MemoryRepository } from './memory.repository.js';

const repository = new MemoryRepository();

interface CollectArgs {
  readonly actor: RunActor;
  readonly runId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly budget: number;
}

function validRequest(args: CollectArgs): boolean {
  return (
    args.budget === MEMORY_CONTEXT_BUDGET_BYTES &&
    typeof args.input.prompt === 'string' &&
    args.input.prompt.trim().length > 0
  );
}

function pieceBytes(label: string, text: string): number {
  return Buffer.byteLength(JSON.stringify([{ label, text }]), 'utf8');
}

function boundedPiece(
  label: string,
  header: string,
  contents: readonly string[],
  budget: number,
): ContextPiece[] {
  const accepted: string[] = [];
  for (const content of contents) {
    const candidate = [
      header,
      ...[...accepted, content].map((item) => `- ${item}`),
    ].join('\n');
    if (pieceBytes(label, candidate) > budget) break;
    accepted.push(content);
  }
  if (accepted.length === 0) return [];
  const text = [header, ...accepted.map((item) => `- ${item}`)].join('\n');
  return pieceBytes(label, text) <= budget ? [{ label, text }] : [];
}

async function collectScopedMemory(
  database: TenantDatabase,
  args: CollectArgs,
  scope: 'user' | 'project',
  label: string,
  header: string,
  audienceAllowed: (audience: MemoryRunAudience) => boolean,
): Promise<ContextPiece[]> {
  if (!validRequest(args)) throw new Error('AI context request denied');
  return database.withTenant(
    { orgId: args.actor.orgId, userId: args.actor.userId },
    async (tx) => {
      const audience = await readMemoryRunAudience(tx, args.runId);
      if (!audience || !audienceAllowed(audience)) return [];
      const key = memoryScopeKey(audience, scope);
      if (!key || !(await memoryEnabled(tx, key))) return [];
      const page = await repository.listPage(tx, key, 100);
      return boundedPiece(
        label,
        header,
        page.items.map((item) => item.content),
        args.budget,
      );
    },
  );
}

/** F9 S5/S6: personal memory is strictly initiator-private. The provider
 * recomputes share/matter audience facts at collection time rather than
 * trusting proposal-time capability state. */
@Injectable()
export class MemoryPersonalContextProvider implements ContextProvider {
  readonly id = MEMORY_PERSONAL_CONTEXT_ID;
  readonly version = 1;

  constructor(private readonly database: TenantDatabase) {}

  collect(args: CollectArgs): Promise<ContextPiece[]> {
    return collectScopedMemory(
      this.database,
      args,
      'user',
      this.id,
      'Personal memory (private to the initiating user; newest first):',
      userMemoryAudienceAllowed,
    );
  }
}

/** F9 S5/S6: matter memory is shared matter context for every member who may
 * read the matter, including viewers; write eligibility is enforced separately
 * by the proposal path. */
@Injectable()
export class MemoryMatterContextProvider implements ContextProvider {
  readonly id = MEMORY_MATTER_CONTEXT_ID;
  readonly version = 1;

  constructor(private readonly database: TenantDatabase) {}

  collect(args: CollectArgs): Promise<ContextPiece[]> {
    return collectScopedMemory(
      this.database,
      args,
      'project',
      this.id,
      'Matter memory (shared with matter members; newest first):',
      matterMemoryReadAllowed,
    );
  }
}
