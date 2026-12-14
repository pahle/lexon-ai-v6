// The two read-only skill tools (F21 spec S5). Both are kind 'read';
// per-run state lives in SkillRunStateStore keyed by the execution context's
// runId. Skill content is UNTRUSTED (K1): bodies and references return
// inner-fenced with a collision-checked nonce, exactly like workflow
// instructions. Access is re-checked inside the tenant transaction on every
// call — mid-run revocation fails closed with a typed outcome.

import { randomBytes } from 'node:crypto';
import {
  LoadSkillToolInputSchema,
  ReadSkillReferenceToolInputSchema,
  SKILL_REFERENCE_PATH_PATTERN,
  BUILTIN_SKILLS,
} from '@lexon/contracts';
import type {
  ReadToolDefinition,
  ToolExecutionContext,
} from '../chat/index.js';
import { requireSession } from '../../infrastructure/db/index.js';
import { skillRunStates, type SkillRunStateStore } from './skills-run-state.js';

export interface SkillsToolsDeps {
  readonly store?: SkillRunStateStore;
}

interface ResolvedSkill {
  readonly name: string;
  readonly scope: 'built_in' | 'organization' | 'personal';
  readonly body: string;
  readonly references: string[];
}

async function resolveByName(
  tx: import('../../infrastructure/db/index.js').TenantSession,
  name: string,
): Promise<ResolvedSkill | null> {
  const builtin = BUILTIN_SKILLS.find((skill) => skill.slug === name);
  const custom = await (async () => {
    const { client } = requireSession(tx);
    return (
      await client.query<{
        scope: 'organization' | 'personal';
        body: string;
        enabled_in_org: boolean;
      }>(
        // RLS makes invisible rows absent — uniform with not-found. The
        // org-wide toggle fails closed here as well: a toggled-off skill
        // cannot load mid-run even when still technically visible.
        `SELECT scope,body,enabled_in_org FROM app.skills WHERE name=$1
         ORDER BY updated_at DESC, id LIMIT 1`,
        [name],
      )
    ).rows[0];
  })();
  if (!builtin && !custom) return null;
  if (builtin)
    return {
      name: builtin.slug,
      scope: 'built_in',
      body: builtin.body,
      references: builtin.references.map((reference) => reference.path),
    };
  if (!custom) return null;
  if (custom.scope === 'organization' && custom.enabled_in_org !== true)
    return null;
  const { client } = requireSession(tx);
  const refs = (
    await client.query<{ path: string }>(
      `SELECT r.path FROM app.skill_references r
       JOIN app.skills s ON s.org_id=r.org_id AND s.id=r.skill_id
       WHERE s.name=$1 ORDER BY r.path`,
      [name],
    )
  ).rows.map((row) => `references/${row.path}`);
  return {
    name,
    scope: custom.scope,
    body: custom.body,
    references: refs,
  };
}

function fence(kind: string, body: string, nonce: string): string {
  return [
    `BEGIN ${kind} nonce="${nonce}"`,
    body,
    `END ${kind} nonce="${nonce}"`,
  ].join('\n');
}

function nonceFor(...texts: string[]): string {
  // Collision-checked nonce generation — same discipline as workflow-context.
  let nonce: string;
  do {
    nonce = randomBytes(16).toString('hex');
  } while (texts.some((text) => text.includes(nonce)));
  return nonce;
}

export function createLoadSkillTool(deps: SkillsToolsDeps): ReadToolDefinition {
  return {
    id: 'load_skill',
    version: 1,
    kind: 'read',
    pauseKind: null,
    inputSchema: LoadSkillToolInputSchema,
    timeoutMs: 5_000,
    maxResultBytes: 16_384,
    capabilities: ['skills.read'],
    execute: async (input: unknown, context: ToolExecutionContext) => {
      const parsed = LoadSkillToolInputSchema.parse(input);
      const store = deps.store ?? skillRunStates;
      if (!context.tenant) return { status: 'unavailable' };
      const cached = store.cachedLoad(context.runId, parsed.name);
      if (cached) {
        const nonce = nonceFor(cached.body, parsed.name);
        return {
          status: 'ok',
          name: parsed.name,
          instructions: fence('SKILL INSTRUCTIONS', cached.body, nonce),
          references: cached.references,
          cached: true,
          activity: {
            v: 1,
            skillName: parsed.name,
            scope: null,
            errorKind: null,
            state: 'done',
          },
        };
      }
      const resolved = await resolveByName(context.tenant, parsed.name);
      if (!resolved)
        return {
          status: 'not_found',
          activity: {
            v: 1,
            skillName: parsed.name,
            scope: null,
            errorKind: 'not_found',
            state: 'error',
          },
        };
      if (
        !store.consumeLoadBudget(
          context.runId,
          resolved.name,
          resolved.body,
          resolved.references,
        )
      )
        return {
          status: 'limit_reached',
          kind: 'load_budget',
          message:
            'Skill load budget for this run is exhausted (5 skills). Answer with the skills already loaded.',
          activity: {
            v: 1,
            skillName: parsed.name,
            scope: null,
            errorKind: 'load_budget',
            state: 'error',
          },
        };
      const nonce = nonceFor(resolved.body, resolved.name);
      return {
        status: 'ok',
        name: resolved.name,
        instructions: fence('SKILL INSTRUCTIONS', resolved.body, nonce),
        references: resolved.references,
        activity: {
          v: 1,
          skillName: resolved.name,
          scope: resolved.scope,
          errorKind: null,
          state: 'done',
        },
      };
    },
  };
}

export function createReadSkillReferenceTool(
  deps: SkillsToolsDeps,
): ReadToolDefinition {
  return {
    id: 'read_skill_reference',
    version: 1,
    kind: 'read',
    pauseKind: null,
    inputSchema: ReadSkillReferenceToolInputSchema,
    timeoutMs: 5_000,
    maxResultBytes: 16_384,
    capabilities: ['skills.read'],
    execute: async (input: unknown, context: ToolExecutionContext) => {
      const parsed = ReadSkillReferenceToolInputSchema.parse(input);
      const store = deps.store ?? skillRunStates;
      if (!context.tenant) return { status: 'unavailable' };
      if (!SKILL_REFERENCE_PATH_PATTERN.test(parsed.path))
        return {
          status: 'not_found',
          activity: {
            v: 1,
            skillName: parsed.name,
            path: parsed.path,
            errorKind: 'not_found',
            state: 'error',
          },
        };
      if (!store.consumeReferenceBudget(context.runId))
        return {
          status: 'limit_reached',
          kind: 'reference_budget',
          message:
            'Skill reference budget for this run is exhausted (10 reads). Answer with what you have.',
          activity: {
            v: 1,
            skillName: parsed.name,
            path: parsed.path,
            errorKind: 'reference_budget',
            state: 'error',
          },
        };
      const builtin = BUILTIN_SKILLS.find(
        (skill) => skill.slug === parsed.name,
      );
      let content: string | null = null;
      if (builtin) {
        content =
          builtin.references.find((reference) => reference.path === parsed.path)
            ?.content ?? null;
      } else {
        const { client } = requireSession(context.tenant);
        const row = (
          await client.query<{ content: string }>(
            `SELECT r.content FROM app.skill_references r
             JOIN app.skills s ON s.org_id=r.org_id AND s.id=r.skill_id
             WHERE s.name=$1 AND r.path=$2`,
            [parsed.name, parsed.path.replace(/^references\//, '')],
          )
        ).rows[0];
        content = row?.content ?? null;
      }
      if (content === null)
        return {
          status: 'not_found',
          activity: {
            v: 1,
            skillName: parsed.name,
            path: parsed.path,
            errorKind: 'not_found',
            state: 'error',
          },
        };
      const nonce = nonceFor(content, parsed.path);
      return {
        status: 'ok',
        name: parsed.name,
        path: parsed.path,
        content: fence('SKILL REFERENCE', content, nonce),
        activity: {
          v: 1,
          skillName: parsed.name,
          path: parsed.path,
          errorKind: null,
          state: 'done',
        },
      };
    },
  };
}

export function createSkillsTools(
  deps: SkillsToolsDeps,
): readonly ReadToolDefinition[] {
  return Object.freeze([
    createLoadSkillTool(deps),
    createReadSkillReferenceTool(deps),
  ]);
}
