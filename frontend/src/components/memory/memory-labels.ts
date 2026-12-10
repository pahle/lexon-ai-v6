import type { MemoryItem } from '@lexon/contracts';
import { formatActivityDate } from '@/lib/date-time';

/**
 * Provenance labels derived from the wire contract (spec §9, r23 `.meta`).
 * The contract carries no author display name: manual personal items are
 * always the reader's own ("Added by you"); manual matter items can only be
 * described as member-added ("Added manually"). Chat-approved items name the
 * approval path; the source chat title is not on the wire, so the label ends
 * at "Approved from chat". Reviewer-flagged deviation from the r23 fixture
 * strings ("Added by Andi", "Approved from chat · Seller warranties").
 */
export function memoryProvenanceLabel(item: MemoryItem): string {
  if (item.source === 'ai_proposed') return 'Approved from chat';
  return item.scope === 'user' ? 'Added by you' : 'Added manually';
}

/** The trailing meta line: "Updated Yesterday" / "Updated Nov 12". */
export function memoryUpdatedLabel(item: MemoryItem): string {
  return `Updated ${formatActivityDate(item.updatedAt, { yesterday: true })}`;
}
