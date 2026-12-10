'use client';

import { BrainIcon, PlusIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * r23 `.memempty` — the empty memory list. The add action lives inside the
 * empty block for editors (the card header carries no add button while
 * empty); viewers read the explanation without an action.
 */
export function MemoryEmpty({
  scope,
  editable,
  onAdd,
}: {
  scope: 'personal' | 'matter';
  editable: boolean;
  onAdd?: () => void;
}) {
  return (
    <div className="border-border flex flex-col items-center gap-1 border-t px-3.5 pt-[30px] pb-8 text-center">
      <BrainIcon className="text-muted-foreground size-5" aria-hidden="true" />
      <h3 className="mt-1 text-[14px] font-medium">No {scope} memories yet</h3>
      <p className="text-muted-foreground max-w-[420px] text-[13px] leading-[1.5]">
        {scope === 'personal'
          ? 'Add durable preferences or facts you want Lexon to use in eligible private chats.'
          : 'Owners and editors can add facts Lexon should use in this matter.'}
      </p>
      {editable ? (
        <Button type="button" size="sm" className="mt-2.5" onClick={onAdd}>
          <PlusIcon className="size-3.5" aria-hidden="true" />
          Add memory
        </Button>
      ) : null}
    </div>
  );
}

/**
 * r23 `.memoff` — the disabled-scope note: items stay visible and manageable
 * while Lexon stops using or proposing memories.
 */
export function MemoryOffNote({ scope }: { scope: 'personal' | 'matter' }) {
  return (
    <div className="px-4 pb-3 md:px-5">
      <div
        data-memory-disabled-copy
        className="border-border bg-muted text-muted-foreground rounded-[10px] border px-3 py-2.5 text-[13px] leading-[1.5]"
      >
        {scope === 'personal'
          ? 'Personal memory is off. Lexon does not use or propose personal memories. Your saved items stay private and can still be managed.'
          : 'Matter memory is off. Lexon does not use or propose memories in this matter. Saved items stay visible to members.'}
      </div>
    </div>
  );
}
