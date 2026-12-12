import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { BUILTIN_WORKFLOWS } from '@lexon/contracts';
import { requireSession } from '../../infrastructure/db/index.js';
import type { ReadToolDefinition } from './run-contracts.js';

const uuid = z.uuid();

const ListWorkflowsInputSchema = z.strictObject({
  query: z.string().max(200).optional(),
  scope: z.enum(['built_in', 'organization', 'personal']).optional(),
});

const ReadWorkflowInputSchema = z.strictObject({
  workflowId: uuid,
});

function workflowError(category: string) {
  return { status: 'error', errorCategory: category };
}

/** Inner fence identical to the context provider's (S10): collision-checked
 * nonce, BEGIN/END WORKFLOW INSTRUCTIONS inside the standard tool-result
 * fencing. */
function innerFence(instructions: string, title: string): string {
  let nonce: string;
  do {
    nonce = randomBytes(16).toString('hex');
  } while (instructions.includes(nonce) || title.includes(nonce));
  return [
    `BEGIN WORKFLOW INSTRUCTIONS nonce="${nonce}"`,
    instructions,
    `END WORKFLOW INSTRUCTIONS nonce="${nonce}"`,
  ].join('\n');
}

const listWorkflowsTool: ReadToolDefinition = {
  id: 'list_workflows',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: ListWorkflowsInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['workflows.read'],
  async execute(input, context) {
    try {
      if (!context.tenant) return workflowError('unavailable');
      const args = ListWorkflowsInputSchema.parse(input);
      const { client } = requireSession(context.tenant);
      const params: unknown[] = [];
      const where: string[] = [];
      if (args.scope && args.scope !== 'built_in') {
        params.push(args.scope);
        where.push(`scope=$${params.length}`);
      }
      if (args.query) {
        params.push(`%${args.query}%`);
        where.push(
          `(title ILIKE $${params.length} OR description ILIKE $${params.length})`,
        );
      }
      const result = await client.query<{
        id: string;
        slug: string;
        title: string;
        description: string | null;
        scope: string;
      }>(
        `SELECT id, slug, title, description, scope FROM app.workflows
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY updated_at DESC LIMIT 20`,
        params,
      );
      const rows = result.rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        description: row.description,
        scope: row.scope,
      }));
      if (!args.scope || args.scope === 'built_in') {
        const q = args.query?.toLowerCase();
        for (const builtin of BUILTIN_WORKFLOWS) {
          if (rows.length >= 20) break;
          if (
            q &&
            !builtin.title.toLowerCase().includes(q) &&
            !(builtin.description ?? '').toLowerCase().includes(q)
          )
            continue;
          rows.push({
            id: builtin.id,
            slug: builtin.slug,
            title: builtin.title,
            description: builtin.description,
            scope: 'built_in',
          });
        }
      }
      return { status: 'ok', workflows: rows.slice(0, 20) };
    } catch {
      return workflowError('unavailable');
    }
  },
};

const readWorkflowTool: ReadToolDefinition = {
  id: 'read_workflow',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: ReadWorkflowInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['workflows.read'],
  maxPerRun: 3,
  async execute(input, context) {
    try {
      if (!context.tenant) return workflowError('unavailable');
      const args = ReadWorkflowInputSchema.parse(input);
      const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === args.workflowId);
      let title: string;
      let scope: 'built_in' | 'organization' | 'personal';
      let instructions: string;
      if (builtin) {
        title = builtin.title;
        scope = 'built_in';
        instructions = builtin.instructions;
      } else {
        // Re-verify access inside the execution tenant transaction: the
        // RLS-protected read is the access check — invisible ids error
        // uniformly without leaking existence.
        const { client } = requireSession(context.tenant);
        const result = await client.query<{
          title: string;
          scope: 'organization' | 'personal';
          instructions: string;
        }>('SELECT title, scope, instructions FROM app.workflows WHERE id=$1', [
          args.workflowId,
        ]);
        const row = result.rows[0];
        if (!row) return workflowError('unavailable');
        title = row.title;
        scope = row.scope;
        instructions = row.instructions;
      }
      return {
        status: 'ok',
        workflowId: args.workflowId,
        title,
        scope,
        instructions: innerFence(instructions, title),
        // The executor persists this application receipt and emits the
        // data-workflow-applied event (search-activity parallel).
        application: { workflowId: args.workflowId, title, scope },
      };
    } catch {
      return workflowError('unavailable');
    }
  },
};

export const WORKFLOW_TOOLS: readonly ReadToolDefinition[] = Object.freeze([
  listWorkflowsTool,
  readWorkflowTool,
]);
