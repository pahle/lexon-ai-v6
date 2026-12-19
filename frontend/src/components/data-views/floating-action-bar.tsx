'use client';

import { XIcon } from 'lucide-react';
import type { ComponentType, FC } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

export type BarAction = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onSelect: (ids: string[]) => void;
  destructive?: boolean;
};

/** Fixed 24px (16px on mobile) above the bottom, centered on the content area; shown while rows are selected. */
export const FloatingActionBar: FC<{
  selectedIds: string[];
  actions: BarAction[];
  onClear: () => void;
}> = ({ selectedIds, actions, onClear }) => {
  if (selectedIds.length === 0) return null;
  return (
    <div
      role="toolbar"
      aria-label="Selected rows"
      data-slot="floating-action-bar"
      className="bg-foreground text-background fixed bottom-4 left-1/2 z-15 flex max-w-[calc(100%-24px)] -translate-x-1/2 animate-in fade-in-0 slide-in-from-bottom-2 flex-wrap items-center gap-x-0.5 gap-y-1 rounded-[12px] p-[5px] text-[13px] whitespace-nowrap shadow-[0_12px_32px_-10px_rgba(8,6,6,0.45)] duration-200 motion-reduce:animate-none md:bottom-6 md:left-[calc(50%+var(--sidebar-width,0px)/2)]"
    >
      <span className="inline-flex items-center gap-2 pr-2.5 pl-2 font-medium">
        <Checkbox
          checked
          disabled
          aria-hidden="true"
          tabIndex={-1}
          className="border-background bg-background text-foreground"
        />
        {selectedIds.length} selected
      </span>
      <span
        className="bg-background/25 mx-1 h-[18px] w-px"
        aria-hidden="true"
      />
      {actions.map(({ label, icon: Icon, onSelect, destructive }) => (
        <Button
          key={label}
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onSelect(selectedIds)}
          className={
            destructive
              ? 'h-[30px] rounded-lg px-2.5 text-lexon-red-text hover:bg-background/15 hover:text-lexon-red-text focus-visible:border-background focus-visible:ring-background/50'
              : 'h-[30px] rounded-lg px-2.5 text-background hover:bg-background/15 hover:text-background focus-visible:border-background focus-visible:ring-background/50'
          }
        >
          <Icon className="size-[15px]" aria-hidden="true" />
          {label}
        </Button>
      ))}
      <span
        className="bg-background/25 mx-1 h-[18px] w-px"
        aria-hidden="true"
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Clear selection"
        onClick={onClear}
        className="h-[30px] rounded-lg px-[7px] text-background opacity-80 hover:bg-background/15 hover:text-background focus-visible:border-background focus-visible:ring-background/50"
      >
        <XIcon className="size-[15px]" aria-hidden="true" />
      </Button>
    </div>
  );
};
