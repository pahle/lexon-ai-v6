// Module-level wiring for the web research tools (F11 spec S4): the run
// registry composes tools statically, while runtime dependencies arrive at
// composition time. The holder defaults to the safe dark configuration —
// provider null, empty seed messages — and the runtime providers file calls
// configureWebresearch() once with real dependencies.

import type { SearchProvider } from './search-provider.js';
import type { PageReaderDeps } from './page-reader.service.js';
import type { SubagentWebBudgetConsumer, WebToolsDeps } from './web-tools.js';

interface MutableDeps {
  provider: SearchProvider | null;
  reader?: PageReaderDeps;
  subagentBudgets?: SubagentWebBudgetConsumer;
  initiatingMessage?: (runId: string) => Promise<string>;
}

const holder: { deps: MutableDeps } = {
  deps: { provider: null },
};

export function configureWebresearch(deps: {
  readonly provider: SearchProvider | null;
  readonly reader?: PageReaderDeps;
  readonly subagentBudgets?: SubagentWebBudgetConsumer;
  readonly initiatingMessage?: (runId: string) => Promise<string>;
}): void {
  // Mutate in place: the run registry captured this object at module load —
  // replacing it would leave the composed tools reading the stale default.
  holder.deps.provider = deps.provider;
  if (deps.reader !== undefined) holder.deps.reader = deps.reader;
  if (deps.subagentBudgets !== undefined)
    holder.deps.subagentBudgets = deps.subagentBudgets;
  if (deps.initiatingMessage !== undefined)
    holder.deps.initiatingMessage = deps.initiatingMessage;
}

export function webresearchDeps(): WebToolsDeps {
  return holder.deps;
}
