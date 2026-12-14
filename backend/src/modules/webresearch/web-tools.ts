// The two read-only web research tools (F11 spec S4/S7/S13). Both are
// kind 'read' — stateless from the engine's perspective; per-run state lives
// in WebRunState keyed by the execution context's runId. Typed outcomes are
// successful tool results by design (budget exhaustion especially) so the
// loop terminates gracefully. Zero logging of queries or URLs anywhere.

import {
  ReadWebpageToolInputSchema,
  WebSearchToolInputSchema,
} from '@lexon/contracts';
import type {
  ReadToolDefinition,
  ToolExecutionContext,
} from '../chat/index.js';
import type { SearchProvider } from './search-provider.js';
import {
  readPage,
  paginate,
  type PageReaderDeps,
} from './page-reader.service.js';
import {
  webRunStates,
  normalizeUrl,
  type WebRunStateStore,
} from './web-run-state.js';

const RESULT_CAP_SEARCH = 16 * 1024;
const RESULT_CAP_READ = 24 * 1024;

export type SubagentWebBudgetOutcome =
  'consumed' | 'child_limit' | 'aggregate_limit' | 'unavailable';

export interface SubagentWebBudgetConsumer {
  consumeSearch(input: {
    readonly rootRunId: string;
    readonly childRunId: string;
    readonly childLimit: number;
  }): Promise<SubagentWebBudgetOutcome>;
  consumeRead(input: {
    readonly rootRunId: string;
    readonly childRunId: string;
    readonly childLimit: number;
  }): Promise<SubagentWebBudgetOutcome>;
}

export interface WebToolsDeps {
  readonly provider: SearchProvider | null;
  readonly reader?: PageReaderDeps;
  readonly store?: WebRunStateStore;
  readonly subagentBudgets?: SubagentWebBudgetConsumer;
  // Supplies the run's initiating user-message text for the seed scan.
  readonly initiatingMessage?: (runId: string) => Promise<string>;
}

function subagentBudgetContext(
  context: ToolExecutionContext,
  kind: 'search' | 'read',
): { rootRunId: string; childLimit: number } | null {
  const hierarchy = context.hierarchy;
  const budget = context.webResearchBudget;
  if (
    hierarchy?.depth !== 1 ||
    typeof hierarchy.rootRunId !== 'string' ||
    budget === undefined
  )
    return null;
  return {
    rootRunId: hierarchy.rootRunId,
    childLimit: kind === 'search' ? budget.searches : budget.reads,
  };
}

async function consumeWebBudget(
  deps: WebToolsDeps,
  store: WebRunStateStore,
  context: ToolExecutionContext,
  kind: 'search' | 'read',
): Promise<
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly result: {
        readonly status: 'limit_reached' | 'unavailable';
        readonly kind: string;
        readonly message: string;
      };
    }
> {
  const subagent = subagentBudgetContext(context, kind);
  if (subagent !== null) {
    if (deps.subagentBudgets === undefined)
      return {
        allowed: false,
        result: {
          status: 'unavailable',
          kind: 'web_budget_unavailable',
          message:
            'Research budget enforcement is unavailable. Stop researching and answer with what you have.',
        },
      };
    const outcome =
      kind === 'search'
        ? await deps.subagentBudgets.consumeSearch({
            rootRunId: subagent.rootRunId,
            childRunId: context.runId,
            childLimit: subagent.childLimit,
          })
        : await deps.subagentBudgets.consumeRead({
            rootRunId: subagent.rootRunId,
            childRunId: context.runId,
            childLimit: subagent.childLimit,
          });
    if (outcome === 'consumed') return { allowed: true };
    if (outcome === 'unavailable')
      return {
        allowed: false,
        result: {
          status: 'unavailable',
          kind: 'web_budget_unavailable',
          message:
            'Research budget enforcement is unavailable. Stop researching and answer with what you have.',
        },
      };
    const aggregate = outcome === 'aggregate_limit';
    const noun = kind === 'search' ? 'searches' : 'page reads';
    return {
      allowed: false,
      result: {
        status: 'limit_reached',
        kind: aggregate
          ? `aggregate_${kind === 'search' ? 'search' : 'read'}_budget`
          : `${kind}_budget`,
        message: aggregate
          ? `The shared research budget for this answer is exhausted (24 searches or 36 page reads). Stop researching and answer with what you have.`
          : `Research budget for this subagent is exhausted (${subagent.childLimit} ${noun}). Stop researching and answer with what you have.`,
      },
    };
  }
  const consumed =
    kind === 'search'
      ? store.consumeSearchBudget(context.runId)
      : store.consumeReadBudget(context.runId);
  if (consumed) return { allowed: true };
  return {
    allowed: false,
    result:
      kind === 'search'
        ? {
            status: 'limit_reached',
            kind: 'search_budget',
            message:
              'Search budget for this turn is exhausted (8 searches). Stop researching and answer with what you have.',
          }
        : {
            status: 'limit_reached',
            kind: 'read_budget',
            message:
              'Read budget for this turn is exhausted (12 reads). Stop researching and answer with what you have.',
          },
  };
}

async function ensureSeeded(
  store: WebRunStateStore,
  runId: string,
  deps: WebToolsDeps,
): Promise<void> {
  if (store.isSeeded(runId)) return;
  if (deps.initiatingMessage === undefined) {
    store.markSeeded(runId);
    return;
  }
  const message = await deps.initiatingMessage(runId);
  store.seedFromMessage(runId, message);
}

export function createWebSearchTool(deps: WebToolsDeps): ReadToolDefinition {
  return {
    id: 'web_search',
    version: 1,
    kind: 'read',
    pauseKind: null,
    inputSchema: WebSearchToolInputSchema,
    timeoutMs: 15_000,
    maxResultBytes: RESULT_CAP_SEARCH,
    capabilities: ['webresearch.read'],
    execute: async (input: unknown, context: ToolExecutionContext) => {
      const parsed = WebSearchToolInputSchema.parse(input);
      const store = deps.store ?? webRunStates;
      const budget = await consumeWebBudget(deps, store, context, 'search');
      if (!budget.allowed) return budget.result;
      if (deps.provider === null)
        return { status: 'unavailable', kind: 'not_configured' };
      const outcome = await deps.provider.search(parsed.query, {
        maxResults: 10,
        signal: context.signal,
      });
      if (!outcome.ok)
        return {
          status: 'error',
          kind: outcome.kind,
          activity: {
            v: 1,
            query: parsed.query,
            results: [],
            errorKind: outcome.kind,
            state: 'error',
          },
        };
      await ensureSeeded(store, context.runId, deps);
      for (const result of outcome.results)
        store.allow(context.runId, result.url);
      return {
        status: 'ok',
        results: outcome.results,
        activity: {
          v: 1,
          query: parsed.query,
          results: outcome.results.map((result) => ({
            url: result.url,
            title: result.title,
          })),
          errorKind: null,
          state: 'done',
        },
      };
    },
  };
}

export function createReadWebpageTool(deps: WebToolsDeps): ReadToolDefinition {
  return {
    id: 'read_webpage',
    version: 1,
    kind: 'read',
    pauseKind: null,
    inputSchema: ReadWebpageToolInputSchema,
    timeoutMs: 20_000,
    maxResultBytes: RESULT_CAP_READ,
    capabilities: ['webresearch.read'],
    execute: async (input: unknown, context: ToolExecutionContext) => {
      const parsed = ReadWebpageToolInputSchema.parse(input);
      const store = deps.store ?? webRunStates;
      await ensureSeeded(store, context.runId, deps);
      // Validation before any network access (S7) — exact-match or nothing.
      if (normalizeUrl(parsed.url) === null)
        return { status: 'error', kind: 'invalid_url' };
      if (!store.isAllowed(context.runId, parsed.url))
        return {
          status: 'error',
          kind: 'url_not_allowed',
          message:
            'This URL is not allowlisted in this conversation. Only URLs from search results, same-host page links, or the user may be read.',
        };
      const budget = await consumeWebBudget(deps, store, context, 'read');
      if (!budget.allowed) return budget.result;
      const offset = parsed.offset ?? 0;
      let cached = store.cachedPage(context.runId, parsed.url);
      if (cached === null) {
        const outcome = await readPage(parsed.url, deps.reader ?? {});
        if (!outcome.ok)
          return {
            status: 'error',
            kind: outcome.kind,
            ...(outcome.upstreamStatus === undefined
              ? {}
              : { upstreamStatus: outcome.upstreamStatus }),
            activity: {
              v: 1,
              url: parsed.url,
              finalUrl: null,
              title: null,
              errorKind: outcome.kind,
              state: 'error',
            },
          };
        cached = {
          text: outcome.page.text,
          finalUrl: outcome.page.finalUrl,
          title: outcome.page.title,
          fetchedAt: Date.now(),
        };
        store.cachePage(context.runId, parsed.url, cached);
        // First fetch absorbs the final URL + same-host links (S7).
        store.absorbPageLinks(
          context.runId,
          outcome.page.finalUrl,
          outcome.page.text,
        );
      }
      const slice = paginate(cached.text, offset);
      return {
        status: 'ok',
        finalUrl: cached.finalUrl,
        totalLength: slice.totalLength,
        offset,
        nextOffset: slice.nextOffset,
        content: slice.chunk,
        activity: {
          v: 1,
          url: parsed.url,
          finalUrl: cached.finalUrl,
          title: cached.title,
          errorKind: null,
          state: 'done',
        },
      };
    },
  };
}

export function createWebResearchTools(
  deps: WebToolsDeps,
): readonly ReadToolDefinition[] {
  return [createWebSearchTool(deps), createReadWebpageTool(deps)];
}
