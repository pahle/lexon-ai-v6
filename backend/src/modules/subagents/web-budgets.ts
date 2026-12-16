// F12 spec §7.8: cross-process subagent-tree web budgets. Valkey hashes carry
// only run identifiers and counters — never queries, URLs, titles, or content.
// Every consume is one Lua round trip so child-local and aggregate caps are
// atomic before any network access. Ordinary depth-zero web research does not
// use this backend.

import { Redis } from 'ioredis';
import { z } from 'zod';

export const SUBAGENT_WEB_BUDGET_TTL_MS = 2 * 60 * 60 * 1000;
export const SUBAGENT_AGGREGATE_SEARCH_BUDGET = 24;
export const SUBAGENT_AGGREGATE_READ_BUDGET = 36;

export type SubagentWebBudgetOutcome =
  'consumed' | 'child_limit' | 'aggregate_limit' | 'unavailable';

export interface SubagentWebBudgetConsumeInput {
  readonly rootRunId: string;
  readonly childRunId: string;
  readonly childLimit: number;
}

export interface SubagentWebBudgetsLike {
  consumeSearch(
    input: SubagentWebBudgetConsumeInput,
  ): Promise<SubagentWebBudgetOutcome>;
  consumeRead(
    input: SubagentWebBudgetConsumeInput,
  ): Promise<SubagentWebBudgetOutcome>;
}

const idSchema = z.uuid();
const CONSUME_SCRIPT = `
local child = redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
local total = redis.call('HINCRBY', KEYS[1], 'total', 1)
local child_limit = tonumber(ARGV[2])
local aggregate_limit = tonumber(ARGV[3])
if child > child_limit or total > aggregate_limit then
  redis.call('HINCRBY', KEYS[1], ARGV[1], -1)
  redis.call('HINCRBY', KEYS[1], 'total', -1)
  if child > child_limit then return 1 end
  return 2
end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 0
`;

function validPrefix(prefix: string): boolean {
  return /^[a-zA-Z0-9:_-]{1,96}$/.test(prefix) && !prefix.includes('*');
}

function key(prefix: string, rootRunId: string, kind: 'search' | 'read') {
  return `${prefix}:subagent-web:${rootRunId}:${kind}`;
}

/** Deterministic lifecycle-registration keys for one root answer. Because
 * child counters are hash fields inside these two keys, deletion lanes do not
 * need to know child run ids or scan the keyspace. */
export function subagentWebBudgetKeys(
  prefix: string,
  rootRunId: string,
): readonly string[] {
  if (!validPrefix(prefix) || !idSchema.safeParse(rootRunId).success)
    throw new Error('Invalid subagent web budget key');
  return Object.freeze([
    key(prefix, rootRunId, 'search'),
    key(prefix, rootRunId, 'read'),
  ]);
}

export class SubagentWebBudgets implements SubagentWebBudgetsLike {
  readonly #client: Redis;
  readonly #prefix: string;
  readonly #ttlMs: number;

  constructor(options: {
    readonly url: string;
    readonly prefix: string;
    readonly ttlMs?: number;
  }) {
    if (
      !validPrefix(options.prefix) ||
      (options.ttlMs !== undefined &&
        (!Number.isSafeInteger(options.ttlMs) || options.ttlMs < 1))
    )
      throw new Error('Invalid subagent web budget configuration');
    this.#prefix = options.prefix;
    this.#ttlMs = options.ttlMs ?? SUBAGENT_WEB_BUDGET_TTL_MS;
    this.#client = new Redis(options.url, {
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    // Command promises still reject and fail closed; this listener only keeps
    // the shared client from emitting an unhandled connection error.
    this.#client.on('error', () => undefined);
  }

  consumeSearch(
    input: SubagentWebBudgetConsumeInput,
  ): Promise<SubagentWebBudgetOutcome> {
    return this.#consume('search', SUBAGENT_AGGREGATE_SEARCH_BUDGET, input);
  }

  consumeRead(
    input: SubagentWebBudgetConsumeInput,
  ): Promise<SubagentWebBudgetOutcome> {
    return this.#consume('read', SUBAGENT_AGGREGATE_READ_BUDGET, input);
  }

  async #consume(
    kind: 'search' | 'read',
    aggregateLimit: number,
    input: SubagentWebBudgetConsumeInput,
  ): Promise<SubagentWebBudgetOutcome> {
    if (
      !idSchema.safeParse(input.rootRunId).success ||
      !idSchema.safeParse(input.childRunId).success ||
      !Number.isSafeInteger(input.childLimit) ||
      input.childLimit < 1
    )
      throw new Error('Invalid subagent web budget consume');
    try {
      const result = await this.#client.eval(
        CONSUME_SCRIPT,
        1,
        key(this.#prefix, input.rootRunId, kind),
        input.childRunId,
        String(input.childLimit),
        String(aggregateLimit),
        String(this.#ttlMs),
      );
      if (result === 0) return 'consumed';
      if (result === 1) return 'child_limit';
      if (result === 2) return 'aggregate_limit';
      throw new Error('Unexpected subagent web budget outcome');
    } catch {
      // Hard-cap invariant: a subagent may never exceed its cap merely because
      // the shared atomic counter is unavailable. The tool maps this to a
      // typed unavailable result without network access.
      return 'unavailable';
    }
  }

  close(): void {
    this.#client.disconnect();
  }

  onModuleDestroy(): void {
    this.close();
  }
}
