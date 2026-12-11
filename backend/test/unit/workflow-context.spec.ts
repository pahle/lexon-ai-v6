import { describe, expect, it } from 'vitest';
import { BUILTIN_WORKFLOWS } from '@lexon/contracts';
import {
  CHAT_PROFILES,
  WORKFLOW_CONTEXT_ID,
} from '../../src/modules/chat/chat-profiles.js';
import { beginTestSession } from '../../src/infrastructure/db/testing/provision.js';
import { WorkflowContextProvider } from '../../src/modules/chat/workflow-context.js';
import type { RunActor } from '../../src/modules/identity-access/index.js';

const orgId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const runId = '33333333-3333-4333-8333-333333333333';
const actor = { orgId, userId } as RunActor;

function budget(): number {
  return (CHAT_PROFILES.chat.contextBudgets as Record<string, number>)[
    WORKFLOW_CONTEXT_ID
  ]!;
}

function databaseReturning(rows: readonly Record<string, unknown>[]) {
  return {
    withTenant: async (
      _scope: unknown,
      work: (tx: unknown) => Promise<unknown>,
    ) =>
      work(
        beginTestSession(
          { query: async () => ({ rows: [...rows] }) } as never,
          { orgId, userId } as never,
          {} as never,
        ),
      ),
  };
}

function collect(
  provider: WorkflowContextProvider,
  input: Record<string, unknown>,
  overrideBudget?: number,
) {
  return provider.collect({
    actor,
    runId,
    input: { prompt: 'Apply the workflow.', ...input },
    budget: overrideBudget ?? budget(),
  });
}

describe('WorkflowContextProvider', () => {
  it('exports a registered context provider identity with a 16384 budget on both chat profiles', () => {
    const provider = new WorkflowContextProvider({} as never);
    expect(provider.id).toBe('workflow');
    expect(provider.version).toBe(1);
    expect(budget()).toBe(16_384);
    expect(
      (CHAT_PROFILES['project-chat'].contextBudgets as Record<string, number>)[
        WORKFLOW_CONTEXT_ID
      ],
    ).toBe(16_384);
  });

  it('emits nothing when no workflow is attached', async () => {
    const provider = new WorkflowContextProvider({} as never);
    expect(await collect(provider, {})).toEqual([]);
  });

  it('emits the built-in workflow as a nested-fenced piece with header and collision-checked nonce', async () => {
    const provider = new WorkflowContextProvider({} as never);
    const builtin = BUILTIN_WORKFLOWS[0]!;
    const pieces = await collect(provider, { workflowId: builtin.id });
    expect(pieces).toHaveLength(1);
    const text = pieces[0]!.text;
    expect(pieces[0]!.label).toBe('workflow');
    expect(text.startsWith(`Workflow: ${builtin.title}\n`)).toBe(true);
    const begin = /BEGIN WORKFLOW INSTRUCTIONS nonce="([0-9a-f]{32})"/.exec(
      text,
    );
    expect(begin).not.toBeNull();
    const nonce = begin![1]!;
    expect(text).toContain(`END WORKFLOW INSTRUCTIONS nonce="${nonce}"`);
    expect(text).toContain(builtin.instructions.slice(0, 200));
    // the nonce never collides with the fenced content
    expect(builtin.instructions.includes(nonce)).toBe(false);
  });

  it('fails closed empty when the row is invisible (mid-run revocation)', async () => {
    const provider = new WorkflowContextProvider(
      databaseReturning([]) as never,
    );
    const pieces = await collect(provider, {
      workflowId: '55555555-5555-4555-8555-555555555555',
    });
    expect(pieces).toEqual([]);
  });

  it('reads row workflows through the tenant-scoped path', async () => {
    const row = {
      title: 'Firm positions',
      instructions: '# Steps\n\nApply firm positions.',
    };
    const provider = new WorkflowContextProvider(
      databaseReturning([row]) as never,
    );
    const pieces = await collect(provider, {
      workflowId: '55555555-5555-4555-8555-555555555555',
    });
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.text).toContain('Workflow: Firm positions');
    expect(pieces[0]!.text).toContain('Apply firm positions.');
  });

  it('shrinks oversized instructions within the serialized budget', async () => {
    const huge = '# Steps\n\n' + 'x'.repeat(64_000);
    const provider = new WorkflowContextProvider(
      databaseReturning([{ title: 'Huge', instructions: huge }]) as never,
    );
    const pieces = await collect(provider, {
      workflowId: '55555555-5555-4555-8555-555555555555',
    });
    if (pieces.length) {
      expect(
        Buffer.byteLength(
          JSON.stringify([{ label: 'workflow', text: pieces[0]!.text }]),
        ),
      ).toBeLessThanOrEqual(budget());
    }
  });

  it('rejects collection under a foreign budget (registration self-check)', async () => {
    const provider = new WorkflowContextProvider({} as never);
    await expect(
      collect(provider, { workflowId: BUILTIN_WORKFLOWS[0]!.id }, 1_000),
    ).rejects.toThrow('AI context request denied');
  });
});
