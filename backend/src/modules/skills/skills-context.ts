import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { BUILTIN_SKILLS } from '@lexon/contracts';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import { CHAT_PROFILES, SKILLS_CONTEXT_ID } from '../chat/chat-profiles.js';
import type { ContextPiece, ContextProvider } from '../chat/run-contracts.js';

/** F21 spec S5: Tier-1 progressive disclosure. One bounded catalog piece
 * lists enabled, accessible skills (pinned first) so the model can choose
 * `load_skill`; explicit run attachments (`input.skillKeys`, ≤4 — validated
 * hard-fail-closed at run start) additionally emit each skill's full SKILL.md
 * body as its own nonce-fenced untrusted piece. ENVELOPE DISCIPLINE (binding,
 * owner clarification 1): zero enabled accessible skills AND zero attachments
 * means zero pieces — the 16,384-token real-eval envelope stays intact. */

const CATALOG_ENTRY_CAP = 40;
const CATALOG_BYTES = 3_000;
const DESCRIPTION_CAP = 160;
const ATTACHMENT_CAP = 4;

interface CatalogEntry {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly pinned: boolean;
}

function truncate(text: string, cap: number): string {
  const codePoints = [...text];
  return codePoints.length <= cap
    ? text
    : `${codePoints.slice(0, cap - 1).join('')}…`;
}

function nonceFor(...texts: string[]): string {
  let nonce: string;
  do {
    nonce = randomBytes(16).toString('hex');
  } while (texts.some((text) => text.includes(nonce)));
  return nonce;
}

@Injectable()
export class SkillsContextProvider implements ContextProvider {
  readonly id = SKILLS_CONTEXT_ID;
  readonly version = 1;

  constructor(private readonly database: TenantDatabase) {}

  async collect(args: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly budget: number;
  }): Promise<ContextPiece[]> {
    if (
      args.budget !== CHAT_PROFILES['chat'].contextBudgets[this.id] ||
      typeof args.input.prompt !== 'string' ||
      !args.input.prompt.trim()
    )
      throw new Error('AI context request denied');
    const attachments = Array.isArray(args.input.skillKeys)
      ? args.input.skillKeys.filter(
          (key): key is string => typeof key === 'string',
        )
      : [];
    return this.database.withTenant(
      { orgId: args.actor.orgId, userId: args.actor.userId },
      async (tx) => {
        const { client, ctx } = requireSession(tx);
        // RLS scopes every row to what the actor may see; preferences and the
        // org-wide toggle decide effective enablement. Built-ins are frozen
        // constants — preference rows key them as builtin:<slug>.
        const preferences = new Map(
          (
            await client.query<{ skill_key: string; enabled: boolean }>(
              'SELECT skill_key,enabled FROM app.skill_user_preferences WHERE org_id=$1 AND user_id=$2',
              [ctx.orgId, ctx.userId],
            )
          ).rows.map((row) => [row.skill_key, row.enabled]),
        );
        // Pins belong to the run's matter: resolved through the chat exactly
        // like ProjectContextProvider — standalone chats carry no pins.
        const runRow = (
          await client.query<{
            project_id: string | null;
            resolved_config: unknown;
          }>(
            `SELECT c.project_id, r.resolved_config FROM app.ai_runs r
             JOIN app.chats c ON c.org_id=r.org_id
               AND c.id::text=r.resolved_config->'resourceIds'->>0
             WHERE r.org_id=$1 AND r.id=$2`,
            [ctx.orgId, args.runId],
          )
        ).rows[0];
        // ENVELOPE GATE (owner clarification 1): when skills.read was not
        // effective at run start — the eval harness disables it for non-skill
        // families — the provider emits NOTHING: no catalog, no attachments,
        // zero token cost regardless of what is enabled. Production wiring
        // grants it by default, so product behavior is unchanged.
        const effective = (
          runRow?.resolved_config as { effectiveCapabilities?: unknown } | null
        )?.effectiveCapabilities;
        if (!Array.isArray(effective) || !effective.includes('skills.read'))
          return [];
        const projectId = runRow?.project_id;
        const pins = new Set(
          projectId
            ? (
                await client.query<{ skill_key: string }>(
                  'SELECT skill_key FROM app.matter_pinned_skills WHERE org_id=$1 AND project_id=$2',
                  [ctx.orgId, projectId],
                )
              ).rows.map((row) => row.skill_key)
            : [],
        );
        const entries: CatalogEntry[] = [];
        for (const builtin of BUILTIN_SKILLS) {
          const key = `builtin:${builtin.slug}`;
          if (preferences.get(key) === false) continue;
          entries.push({
            key,
            name: builtin.slug,
            description: truncate(builtin.description, DESCRIPTION_CAP),
            pinned: pins.has(key),
          });
        }
        const rows = await client.query<{
          id: string;
          scope: string;
          name: string;
          description: string;
          enabled_in_org: boolean;
        }>(
          `SELECT id,scope,name,description,enabled_in_org FROM app.skills
           ORDER BY updated_at DESC, id`,
        );
        for (const row of rows.rows) {
          const key = `custom:${row.id}`;
          if (row.scope === 'organization' && row.enabled_in_org !== true)
            continue;
          if (preferences.get(key) === false) continue;
          entries.push({
            key,
            name: row.name,
            description: truncate(row.description, DESCRIPTION_CAP),
            pinned: pins.has(key),
          });
        }
        entries.sort((a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1));
        const pieces: ContextPiece[] = [];
        if (entries.length > 0) {
          let catalog = entries
            .slice(0, CATALOG_ENTRY_CAP)
            .map(
              (entry) =>
                `- ${entry.name}${entry.pinned ? ' (pinned)' : ''}: ${entry.description}`,
            )
            .join('\n');
          while (
            catalog.length > 0 &&
            Buffer.byteLength(catalog) > CATALOG_BYTES
          ) {
            const lines = catalog.split('\n');
            lines.pop();
            catalog = lines.join('\n');
          }
          if (catalog)
            pieces.push({
              label: 'skills-catalog',
              text: `Available skills (use load_skill to apply one):\n${catalog}`,
            });
        }
        for (const key of attachments.slice(0, ATTACHMENT_CAP)) {
          const attached = await this.attachmentBody(client, key);
          if (!attached) continue;
          const nonce = nonceFor(attached.body, attached.name);
          pieces.push({
            label: `skill:${attached.name}`,
            text: [
              `Skill: ${attached.name}`,
              '',
              `BEGIN SKILL INSTRUCTIONS nonce="${nonce}"`,
              attached.body,
              `END SKILL INSTRUCTIONS nonce="${nonce}"`,
            ].join('\n'),
          });
        }
        return pieces;
      },
    );
  }

  private async attachmentBody(
    client: {
      query: <T>(sql: string, params: unknown[]) => Promise<{ rows: T[] }>;
    },
    key: string,
  ): Promise<{ name: string; body: string } | null> {
    if (key.startsWith('builtin:')) {
      const slug = key.slice('builtin:'.length);
      const builtin = BUILTIN_SKILLS.find((skill) => skill.slug === slug);
      return builtin ? { name: builtin.slug, body: builtin.body } : null;
    }
    if (!key.startsWith('custom:')) return null;
    const row = (
      await client.query<{ name: string; body: string }>(
        'SELECT name,body FROM app.skills WHERE id=$1',
        [key.slice('custom:'.length)],
      )
    ).rows[0];
    return row ?? null;
  }
}
