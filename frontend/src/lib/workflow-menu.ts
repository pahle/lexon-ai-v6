import type { WorkflowSummary } from '@lexon/contracts';

/**
 * S8 slash-token detection: `/` at composer position 0 or after leading
 * whitespace opens the menu; the token runs to the first whitespace — text
 * after it means the user moved on and the menu closes silently.
 */
export function slashQuery(text: string): string | null {
  const match = /^\s*\/(\S*)$/.exec(text);
  return match ? (match[1] ?? '') : null;
}

const SCOPE_ORDER = { built_in: 0, organization: 1, personal: 2 } as const;

/** S8 ranking: slug-prefix matches first, then title substring matches;
 * scope ordering Built-in < Organization < Personal breaks ties. Caps at 8. */
export function rankWorkflows(
  workflows: readonly WorkflowSummary[],
  query: string,
): WorkflowSummary[] {
  const q = query.trim().toLowerCase();
  const slugHits: WorkflowSummary[] = [];
  const titleHits: WorkflowSummary[] = [];
  for (const workflow of workflows) {
    if (!q || workflow.slug.toLowerCase().startsWith(q))
      slugHits.push(workflow);
    else if (workflow.title.toLowerCase().includes(q)) titleHits.push(workflow);
  }
  const byScope = (a: WorkflowSummary, b: WorkflowSummary) =>
    SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] ||
    a.title.localeCompare(b.title);
  return [
    ...slugHits.sort(byScope),
    ...titleHits.sort(byScope).filter((w) => !slugHits.includes(w)),
  ].slice(0, 8);
}
