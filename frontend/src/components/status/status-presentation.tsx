import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type StatusTone =
  | 'processing'
  | 'success'
  | 'warning'
  | 'attention'
  | 'failed'
  | 'stopped'
  | 'neutral';

export const STATUS_TONES: Record<
  StatusTone,
  { icon: LucideIcon | null; className: string }
> = {
  processing: {
    icon: LoaderCircleIcon,
    className: 'text-muted-foreground',
  },
  success: {
    icon: CircleCheckIcon,
    className: 'text-lexon-success',
  },
  warning: {
    icon: TriangleAlertIcon,
    className: 'text-lexon-warning',
  },
  attention: {
    icon: CircleAlertIcon,
    className: 'text-lexon-red-text',
  },
  failed: {
    icon: CircleAlertIcon,
    className: 'text-lexon-red-text',
  },
  stopped: {
    icon: CircleSlashIcon,
    className: 'text-muted-foreground',
  },
  neutral: {
    icon: null,
    className: 'bg-muted text-foreground',
  },
};

const STATUS_DOT_MARK_CLASS: Record<StatusTone, string> = {
  processing: 'bg-muted-foreground',
  success: 'bg-lexon-success',
  warning: 'bg-lexon-warning',
  attention: 'bg-lexon-red-text',
  failed: 'bg-lexon-red-text',
  stopped: 'bg-muted-foreground',
  neutral: 'bg-muted-foreground',
};

export function StatusBadge({
  tone,
  label,
  className,
  showIcon = true,
}: {
  tone: StatusTone;
  label: ReactNode;
  className?: string;
  showIcon?: boolean;
}) {
  const presentation = STATUS_TONES[tone];
  const Icon = presentation.icon;
  return (
    <Badge
      variant="outline"
      data-tone={tone}
      className={cn(
        tone === 'attention' || tone === 'failed'
          ? 'border-lexon-red-text/45'
          : 'border-current/25',
        presentation.className,
        className,
      )}
    >
      {showIcon && Icon ? (
        <Icon aria-hidden="true" data-icon="inline-start" />
      ) : null}
      {label}
    </Badge>
  );
}

export function StatusDot({
  tone,
  label,
}: {
  tone: StatusTone;
  label: ReactNode;
}) {
  const presentation = STATUS_TONES[tone];
  return (
    <span
      data-slot="status-dot"
      data-tone={tone}
      className={cn('inline-flex items-center gap-1.5', presentation.className)}
    >
      <span
        aria-hidden="true"
        data-slot="status-dot-mark"
        className={cn('size-1.5 rounded-full', STATUS_DOT_MARK_CLASS[tone])}
      />
      {label}
    </span>
  );
}
