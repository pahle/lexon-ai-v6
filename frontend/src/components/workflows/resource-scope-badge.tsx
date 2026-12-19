import { Badge } from '../ui/badge';

export type ResourceScope = 'built_in' | 'organization' | 'personal';

const SCOPE_LABEL: Record<ResourceScope, string> = {
  built_in: 'Built-in',
  organization: 'Organization',
  personal: 'Personal',
};

/** Shared scope pill for workflows and skills. `marker` preserves each
 * surface's existing automation hook without duplicating the visual rule. */
export function ResourceScopeBadge({
  scope,
  marker,
  className,
}: {
  scope: ResourceScope;
  marker: 'data-wf-scope' | 'data-sk-scope';
  className?: string | undefined;
}) {
  return (
    <Badge variant="outline" {...{ [marker]: scope }} className={className}>
      {SCOPE_LABEL[scope]}
    </Badge>
  );
}
