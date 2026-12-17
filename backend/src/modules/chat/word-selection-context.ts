import {
  wordChatContextSchema,
  wordChatContextWithinByteCap,
} from '@lexon/contracts';
import type { ContextPiece, ContextProvider } from './run-contracts.js';

/**
 * F19 task 9 word selection context provider (spec §4.7): collects the
// client-supplied selection and neighboring context as UNTRUSTED pieces.
 * Fencing is never the provider's job — renderContexts applies the canonical
 * collision-checked nonce fencing centrally, so document-derived instructions
 * can never impersonate the system or the user. The provider's job is exact
 * validation: schema, per-field caps, and the 64 KiB serialized byte cap.
 * Invalid or absent context yields zero pieces — never an error leaking
// document content, never a partial bypass.
 */
export const WORD_SELECTION_CONTEXT_ID = 'word-selection';

export function createWordSelectionContextProvider(): ContextProvider {
  return {
    id: WORD_SELECTION_CONTEXT_ID,
    version: 1,
    async collect({ input }) {
      const raw = input['wordContext'];
      if (raw === undefined || raw === null) return [];
      const parsed = wordChatContextSchema.safeParse(raw);
      if (!parsed.success) return [];
      if (!wordChatContextWithinByteCap(parsed.data)) return [];
      const pieces: ContextPiece[] = [];
      if (parsed.data.selection.length > 0) {
        pieces.push({
          label: 'word-selection',
          text: parsed.data.selection,
        });
      }
      if (parsed.data.neighboringContext.length > 0) {
        pieces.push({
          label: 'word-neighboring-context',
          text: parsed.data.neighboringContext,
        });
      }
      return pieces;
    },
  };
}
