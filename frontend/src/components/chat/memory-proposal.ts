/**
 * The propose_memory args as the UI reads them: the model's core input plus
 * the server-enriched `display` object the validateProposal hook stamps into
 * the hash-bound args (F9 spec S4). Shared by the approval dock and the
 * decision-record rows; everything is read defensively — a malformed or
 * partial shape degrades instead of throwing.
 */
export interface MemoryProposalFields {
  readonly scope: 'user' | 'project' | undefined;
  readonly operation: 'add' | 'update' | undefined;
  readonly content: string | undefined;
  readonly reason: string | undefined;
  readonly scopeLabel: string | undefined;
  readonly previousContent: string | undefined;
}

export function readMemoryProposal(
  input: Record<string, unknown> | undefined,
): MemoryProposalFields {
  const display =
    input?.display !== null &&
    typeof input?.display === 'object' &&
    !Array.isArray(input.display)
      ? (input.display as Record<string, unknown>)
      : undefined;
  const scopeLabel =
    typeof display?.scopeLabel === 'string' && display.scopeLabel.length > 0
      ? display.scopeLabel
      : input?.scope === 'user'
        ? 'Personal memory'
        : input?.scope === 'project'
          ? 'Matter memory'
          : undefined;
  return {
    scope:
      input?.scope === 'user' || input?.scope === 'project'
        ? input.scope
        : undefined,
    operation:
      input?.operation === 'add' || input?.operation === 'update'
        ? input.operation
        : undefined,
    content: typeof input?.content === 'string' ? input.content : undefined,
    reason:
      typeof input?.reason === 'string' && input.reason.length > 0
        ? input.reason
        : undefined,
    scopeLabel,
    previousContent:
      typeof display?.previousContent === 'string'
        ? display.previousContent
        : undefined,
  };
}
