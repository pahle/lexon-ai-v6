import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { BUILTIN_WORKFLOWS } from '@lexon/contracts';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import { CHAT_PROFILES, WORKFLOW_CONTEXT_ID } from './chat-profiles.js';
import type { ContextPiece, ContextProvider } from './run-contracts.js';

/**
 * F10 §6/S10: emits the attached workflow's instructions as an UNTRUSTED
 * context piece with nested fencing — the executor's renderContexts applies
 * the outer BEGIN UNTRUSTED CONTEXT fence; this provider emits the inner
 * BEGIN/END WORKFLOW INSTRUCTIONS fence with the same collision-checked
 * nonce randomness. Inaccessible or missing workflows emit nothing: run
 * start already hard-failed on explicit attachment, so reaching collect
 * with an invisible workflow means mid-run revocation, which must fail
 * closed (empty) at the next step rather than inject stale procedure.
 */
@Injectable()
export class WorkflowContextProvider implements ContextProvider {
  readonly id = WORKFLOW_CONTEXT_ID;
  readonly version = 1;

  constructor(private readonly database: TenantDatabase) {}

  async collect(args: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly budget: number;
  }): Promise<ContextPiece[]> {
    const budgets = CHAT_PROFILES['chat'].contextBudgets[this.id];
    if (
      args.budget !== budgets ||
      typeof args.input.prompt !== 'string' ||
      !args.input.prompt.trim()
    )
      throw new Error('AI context request denied');
    const workflowId = args.input.workflowId;
    if (typeof workflowId !== 'string' || !workflowId) return [];
    const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === workflowId);
    let title: string;
    let instructions: string;
    if (builtin) {
      title = builtin.title;
      instructions = builtin.instructions;
    } else {
      const row = await this.database.withTenant(
        { orgId: args.actor.orgId, userId: args.actor.userId },
        async (tx) => {
          const { client } = requireSession(tx);
          const result = await client.query<{
            title: string;
            instructions: string;
          }>('SELECT title, instructions FROM app.workflows WHERE id=$1', [
            workflowId,
          ]);
          return result.rows[0];
        },
      );
      if (!row) return [];
      title = row.title;
      instructions = row.instructions;
    }
    if (!instructions.trim()) return [];
    let nonce: string;
    do {
      nonce = randomBytes(16).toString('hex');
    } while (instructions.includes(nonce) || title.includes(nonce));
    let text = [
      `Workflow: ${title}`,
      '',
      `BEGIN WORKFLOW INSTRUCTIONS nonce="${nonce}"`,
      instructions,
      `END WORKFLOW INSTRUCTIONS nonce="${nonce}"`,
    ].join('\n');
    // One bounded piece: shrink the instructions tail rather than the header
    // when the serialized piece would exceed the profile's budget.
    while (
      text.length > 0 &&
      Buffer.byteLength(JSON.stringify([{ label: 'workflow', text }])) >
        args.budget
    )
      text = text.slice(0, Math.floor(text.length / 2));
    if (!text) return [];
    return [{ label: 'workflow', text }];
  }
}
