import type { WorkflowScope } from '@lexon/contracts';
import { ResourceScopeBadge } from './resource-scope-badge';

/** Scope pill shown on catalog rows, detail headers, slash-menu rows, and the
 * composer chip (r24). Shared by T5/T6/T7 — ownership declared in the plan. */
export function WorkflowScopeBadge({
  scope,
  className,
}: {
  scope: WorkflowScope;
  className?: string;
}) {
  return (
    <ResourceScopeBadge
      scope={scope}
      marker="data-wf-scope"
      className={className}
    />
  );
}
