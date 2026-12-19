import type { SkillScope } from '@/lib/skills-api';
import { ResourceScopeBadge } from '../workflows/resource-scope-badge';

export function SkillScopeBadge({
  scope,
  className,
}: {
  scope: SkillScope;
  className?: string;
}) {
  return (
    <ResourceScopeBadge
      scope={scope}
      marker="data-sk-scope"
      className={className}
    />
  );
}
