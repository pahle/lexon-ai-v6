import { Injectable } from '@nestjs/common';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import type { ContextPiece, ContextProvider } from '../chat/index.js';
import {
  TABULAR_CONTEXT_BUDGET,
  TABULAR_CONTEXT_ID,
} from '../chat/chat-profiles.js';
import { TabularReviewAccessService } from './tabular-review-access.service.js';
import type { TabularCell, TabularTypedValue } from '@lexon/contracts';

const VALUE_CAP = 240;
const ROW_CAP = 50;

function valueText(value: TabularTypedValue): string {
  switch (value.type) {
    case 'text':
      return value.text;
    case 'number':
      return value.unit ? `${value.value} ${value.unit}` : `${value.value}`;
    case 'currency':
      return `${value.amount} ${value.currency}`;
    case 'yes_no':
      return value.value ? 'yes' : 'no';
    case 'single_select':
      return value.option;
    case 'multi_select':
      return value.options.join(', ');
    case 'date':
      return value.date;
  }
}

function truncate(text: string, cap: number): string {
  const codePoints = [...text];
  return codePoints.length <= cap
    ? text
    : `${codePoints.slice(0, cap - 1).join('')}…`;
}

function cellLine(cell: TabularCell | undefined, label: string): string {
  if (!cell) return `  ${label}: (no cell)`;
  if (cell.status !== 'done' || cell.value === null)
    return `  ${label}: [${cell.status}]`;
  const suffix =
    cell.verificationState === 'verified'
      ? ''
      : ` (${cell.verificationState})`;
  return `  ${label}: ${truncate(valueText(cell.value), VALUE_CAP)}${suffix}`;
}

/** F13 tabular_chat context: one bounded deterministic summary of the
 * review grid bound to the run's chat through tabular_review_chats. Access is
 * enforced through the central TabularReviewAccessService — matter, share,
 * and ethical-wall denials emit nothing. ENVELOPE DISCIPLINE: when
 * tabular.read was not effective at run start the provider emits zero pieces,
 * so inactive families keep the byte-exact 16,384-token envelope. The
 * executor fences every piece as untrusted data systemically. */
@Injectable()
export class TabularContextProvider implements ContextProvider {
  readonly id = TABULAR_CONTEXT_ID;
  readonly version = 1;

  constructor(
    private readonly database: TenantDatabase,
    private readonly access: TabularReviewAccessService,
  ) {}

  async collect(args: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly budget: number;
  }): Promise<ContextPiece[]> {
    if (
      args.budget !== TABULAR_CONTEXT_BUDGET ||
      typeof args.input.prompt !== 'string' ||
      !args.input.prompt.trim()
    )
      throw new Error('AI context request denied');
    return this.database.withTenant(
      { orgId: args.actor.orgId, userId: args.actor.userId },
      async (tx) => {
        const { client, ctx } = requireSession(tx);
        const runRow = (
          await client.query<{
            review_id: string | null;
            resolved_config: unknown;
          }>(
            `SELECT rc.review_id, r.resolved_config
             FROM app.ai_runs r
             LEFT JOIN app.chats c ON c.org_id=r.org_id
               AND c.id::text=r.resolved_config->'resourceIds'->>0
             LEFT JOIN app.tabular_review_chats rc
               ON rc.org_id=c.org_id AND rc.chat_id=c.id
             WHERE r.org_id=$1 AND r.id=$2`,
            [ctx.orgId, args.runId],
          )
        ).rows[0];
        if (!runRow?.review_id) return [];
        // Envelope gate: identical discipline to skills — a run whose
        // tabular.read capability was not effective at start pays zero bytes.
        const effective = (
          runRow.resolved_config as { effectiveCapabilities?: unknown } | null
        )?.effectiveCapabilities;
        if (!Array.isArray(effective) || !effective.includes('tabular.read'))
          return [];
        try {
          await this.access.requireReadInSession(tx, runRow.review_id);
        } catch {
          return [];
        }
        const reviewRow = (
          await client.query<{ name: string }>(
            'SELECT name FROM app.tabular_reviews WHERE org_id=$1 AND id=$2',
            [ctx.orgId, runRow.review_id],
          )
        ).rows[0];
        if (!reviewRow) return [];
        const columns = (
          await client.query<{
            id: string;
            position: number;
            label: string;
            output_type: string;
          }>(
            `SELECT id,position,label,output_type FROM app.tabular_columns
             WHERE org_id=$1 AND review_id=$2 ORDER BY position,id`,
            [ctx.orgId, runRow.review_id],
          )
        ).rows;
        const rows = (
          await client.query<{
            id: string;
            position: number;
            document_label: string;
          }>(
            `SELECT r.id,r.position,d.display_name AS document_label
             FROM app.tabular_rows r
             JOIN app.document_versions v ON v.org_id=r.org_id AND v.id=r.document_version_id
             JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
             WHERE r.org_id=$1 AND r.review_id=$2 ORDER BY r.position,r.id LIMIT $3`,
            [ctx.orgId, runRow.review_id, ROW_CAP],
          )
        ).rows;
        const cells = (
          await client.query<{
            row_id: string;
            column_id: string;
            status: TabularCell['status'];
            value_json: TabularTypedValue | null;
            verification_state: TabularCell['verificationState'];
          }>(
            `SELECT row_id,column_id,status,value_json,verification_state
             FROM app.tabular_cells WHERE org_id=$1 AND review_id=$2`,
            [ctx.orgId, runRow.review_id],
          )
        ).rows;
        const cellByKey = new Map<
          string,
          {
            status: TabularCell['status'];
            value: TabularTypedValue | null;
            verificationState: TabularCell['verificationState'];
          }
        >();
        for (const cell of cells)
          cellByKey.set(`${cell.row_id}::${cell.column_id}`, {
            status: cell.status,
            value: cell.value_json,
            verificationState: cell.verification_state,
          });
        const header = `Tabular review: ${reviewRow.name}\nColumns: ${columns
          .map((column) => `${column.label} (${column.output_type})`)
          .join(' | ')}`;
        const rowBlocks = rows.map((row) => {
          const lines = columns.map((column) =>
            cellLine(
              (() => {
                const found = cellByKey.get(`${row.id}::${column.id}`);
                return found === undefined
                  ? undefined
                  : ({
                      rowId: row.id,
                      columnId: column.id,
                      status: found.status,
                      value: found.value,
                      citations: [],
                      verificationState: found.verificationState,
                      manuallyEdited: false,
                      manualNote: null,
                      version: 1,
                      updatedAt: '',
                    } satisfies TabularCell);
              })(),
              column.label,
            ),
          );
          return [`Row: ${row.document_label}`, ...lines].join('\n');
        });
        // Deterministic shrinking: drop trailing rows until the serialized
        // piece fits the profile budget; ordering never changes.
        const render = (blocks: readonly string[]): string =>
          [header, ...blocks].join('\n');
        let kept = rowBlocks;
        while (
          kept.length > 0 &&
          Buffer.byteLength(
            JSON.stringify([{ label: 'tabular', text: render(kept) }]),
          ) > args.budget
        )
          kept = kept.slice(0, Math.max(1, Math.floor(kept.length / 2)));
        const text = render(kept);
        if (
          Buffer.byteLength(
            JSON.stringify([{ label: 'tabular', text }]),
          ) > args.budget
        )
          return [];
        return [{ label: 'tabular', text }];
      },
    );
  }
}
