import type { WorkflowScope } from '@lexon/contracts';
import { Badge } from '../ui/badge';

const SCOPE_LABEL: Record<WorkflowScope, string> = {
  built_in: 'Built-in',
  organization: 'Organization',
  personal: 'Personal',
};

/** Scope pill shown on catalog rows, detail headers, slash-menu rows, and the
 * composer chip (r24). Shared by T5/T6/T7 — ownership declared in the plan. */
export function WorkflowScopeBadge({ scope }: { scope: WorkflowScope }) {
  return (
    <Badge variant="outline" data-wf-scope={scope}>
      {SCOPE_LABEL[scope]}
    </Badge>
  );
}
