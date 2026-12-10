'use client';

import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/**
 * r23 `.memscope` — the scope enable row. Owners/editors get the switch;
 * viewers get an On/Off badge instead of a disabled control (the prototype
 * never renders a control the reader cannot use).
 */
export function MemoryScopeRow({
  scope,
  enabled,
  editable,
  pending = false,
  onToggle,
}: {
  scope: 'personal' | 'matter';
  enabled: boolean;
  editable: boolean;
  pending?: boolean;
  onToggle?: (enabled: boolean) => void;
}) {
  return (
    <div
      data-memory-enabled={enabled ? 'true' : 'false'}
      className="border-border flex items-center justify-between gap-3.5 border-t px-4 py-3 md:px-5"
    >
      <div className="min-w-0">
        <p className="text-[14px] leading-normal font-medium">
          Use {scope} memory
        </p>
        <p className="text-muted-foreground mt-0.5 text-[12px] leading-[1.45]">
          {scope === 'personal'
            ? 'Lexon may use these items only in eligible private chats.'
            : 'Lexon may use these items in chats inside this matter.'}
        </p>
      </div>
      {editable ? (
        <Switch
          aria-label={`Use ${scope} memory`}
          checked={enabled}
          disabled={pending}
          onCheckedChange={(next) => onToggle?.(next)}
          className={cn('shrink-0')}
        />
      ) : (
        <span className="bg-muted text-muted-foreground rounded-full px-2 py-px text-xs font-medium">
          {enabled ? 'On' : 'Off'}
        </span>
      )}
    </div>
  );
}
