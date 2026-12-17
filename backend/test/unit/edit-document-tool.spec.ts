import { describe, expect, it } from 'vitest';
import { EditorSuggestionInputSchema } from '@lexon/contracts';
import { editDocumentTool } from '../../src/modules/chat/edit-document-tool.js';

const input = {
  documentId: '123e4567-e89b-42d3-a456-426614174000',
  versionId: '123e4567-e89b-42d3-a456-426614174001',
  substitutions: [
    {
      find: 'within 7 days',
      replace: 'within 30 days',
      reason: 'Align the payment deadline.',
    },
  ],
};

describe('edit_document contract', () => {
  it('accepts the bounded substitution proposal shape', () => {
    expect(EditorSuggestionInputSchema.parse(input)).toEqual(input);
  });

  it('rejects empty, oversized, and extra-field proposals', () => {
    expect(
      EditorSuggestionInputSchema.safeParse({ ...input, substitutions: [] })
        .success,
    ).toBe(false);
    expect(
      EditorSuggestionInputSchema.safeParse({ ...input, author: 'attacker' })
        .success,
    ).toBe(false);
    expect(
      EditorSuggestionInputSchema.safeParse({
        ...input,
        substitutions: [
          { ...input.substitutions[0], find: `x${'a'.repeat(4_000)}` },
        ],
      }).success,
    ).toBe(false);
  });

  it('is an approval-paused transactional write behind editor.write', () => {
    expect(editDocumentTool).toMatchObject({
      id: 'edit_document',
      kind: 'write',
      pauseKind: 'approval',
      capabilities: ['editor.write'],
      idempotency: { mode: 'transactional' },
    });
    expect(editDocumentTool.maxInputBytes).toBeLessThanOrEqual(16_384);
    expect(editDocumentTool.timeoutMs).toBeLessThanOrEqual(20_000);
  });
});
