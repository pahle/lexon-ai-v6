import { Badge } from '../ui/badge';

const SCOPE_LABEL = {
  built_in: 'Built-in',
  organization: 'Organization',
  personal: 'Personal',
} as const;

export function ScopeBadge({
  scope,
  kind,
  className,
}: {
  scope: 'built_in' | 'organization' | 'personal';
  kind: 'workflow' | 'skill';
  className?: string;
}) {
  const marker = kind === 'workflow' ? 'data-wf-scope' : 'data-sk-scope';
  return (
    <Badge variant="outline" {...{ [marker]: scope }} className={className}>
      {SCOPE_LABEL[scope]}
    </Badge>
  );
}
