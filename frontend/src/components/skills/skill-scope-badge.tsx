import type { SkillScope } from '@/lib/skills-api';
import { Badge } from '../ui/badge';

const LABEL: Record<SkillScope, string> = {
  built_in: 'Built-in',
  organization: 'Organization',
  personal: 'Personal',
};
export function SkillScopeBadge({
  scope,
  className,
}: {
  scope: SkillScope;
  className?: string;
}) {
  return (
    <Badge variant="outline" data-sk-scope={scope} className={className}>
      {LABEL[scope]}
    </Badge>
  );
}
